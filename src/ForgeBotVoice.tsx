import { useRef, useState } from "react";
import { GoogleGenAI, InteractionWebRTCTransport } from "@google/genai";
import type { SupabaseClient } from "@supabase/supabase-js";

interface ForgeBotVoiceProps {
  supabase: SupabaseClient;
}

type TranscriptEntry = {
  source: string;
  parts: string[];
};

const CONVERSATION_ID = "forgebot-default";

function expressionFromText(text: string): string {
  const value = text.toLowerCase();

  if (/\b(angry|furious|annoyed|irritated|mad|unacceptable)\b/.test(value)) return "angry";
  if (/\b(sorry|sad|unfortunately|miss you|that's hard|disappointed)\b/.test(value)) return "sad";
  if (/\b(wow|whoa|really\?|seriously\?|no way|amazing)\b/.test(value)) return "surprised";
  if (/\b(love you|i love|adore|you're special)\b/.test(value)) return "love";
  if (/\b(great|awesome|excellent|glad|excited|fantastic|wonderful|haha|lol|nice!)\b/.test(value)) return "happy";
  if (/\b(smile|sounds good|happy to help|you're welcome)\b/.test(value)) return "smile";

  return "neutral";
}

export default function ForgeBotVoice({ supabase }: ForgeBotVoiceProps) {
  const [status, setStatus] = useState("ForgeBot is offline");
  const [connected, setConnected] = useState(false);
  const [muted, setMuted] = useState(false);
  const [busy, setBusy] = useState(false);

  const audioRef = useRef<HTMLAudioElement>(null);
  const sessionRef = useRef<any>(null);
  const microphoneRef = useRef<MediaStream | null>(null);
  const receivingRef = useRef(false);
  const bridgeQueueRef = useRef<Promise<void>>(Promise.resolve());

  async function saveVoiceTranscript(role: "user" | "assistant", content: string) {
    const cleanContent = content.trim();
    if (!cleanContent) return;

    const { data, error } = await supabase.functions.invoke(
      "forgebot-voice-memory",
      {
        body: {
          conversation_id: CONVERSATION_ID,
          role,
          content: cleanContent,
        },
      }
    );

    if (error) throw error;
    if (data?.error) throw new Error(data.error);

    console.log(
      "[FORGEBOT MEMORY] Saved:",
      role,
      "Memories extracted:",
      data?.memories_saved ?? 0
    );
  }

  function queueOLEDExpression(expression: string) {
    bridgeQueueRef.current = bridgeQueueRef.current
      .then(async () => {
        const { error } = await supabase.functions.invoke(
          "forgebot-voice-bridge",
          {
            body: {
              conversation_id: CONVERSATION_ID,
              expression,
            },
          }
        );

        if (error) throw error;

        console.log("[FORGEBOT OLED] Expression queued:", expression);
      })
      .catch((error) => {
        console.error("[FORGEBOT OLED] Bridge error:", error);
      });
  }

  async function startVoice() {
    if (busy || connected) return;

    setBusy(true);
    setStatus("Waking up ForgeBot...");

    try {
      const {
        data: { session: userSession },
        error: authError,
      } = await supabase.auth.getSession();

      if (authError || !userSession) {
        throw new Error("Please sign in first.");
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Microphone access requires HTTPS.");
      }

      setStatus("Requesting microphone...");

      const microphone = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      microphoneRef.current = microphone;

      setStatus("Connecting to Gemini Live...");

      const { data, error } = await supabase.functions.invoke(
        "forgebot-live",
        {
          body: {
            conversation_id: CONVERSATION_ID,
          },
        }
      );

      if (error) throw error;

      if (!data?.interaction_id || !data?.auth_token) {
        throw new Error("ForgeBot did not receive a Live connection token.");
      }

      console.log(
        "[FORGEBOT MEMORY] Loaded memories:",
        data.loaded_memory_count ?? 0
      );

      console.log(
        "[FORGEBOT MEMORY] Loaded history:",
        data.loaded_history_count ?? 0
      );

      const ai = new GoogleGenAI({
        apiKey: data.auth_token,
        apiVersion: "v1beta",
      });

      const transport = new InteractionWebRTCTransport({
        mediaStream: microphone,
        audioElement: audioRef.current!,
      });

      const liveSession = await ai.interactions.connect(
        data.interaction_id,
        {
          transport,
          api_version: "v1beta",
        },
        {
          timeout_ms: 30000,
        }
      );

      sessionRef.current = liveSession;
      receivingRef.current = true;

      setConnected(true);
      setMuted(false);
      setStatus("ForgeBot is listening.");

      const transcripts = new Map<string, TranscriptEntry>();

      (async () => {
        try {
          for await (const event of liveSession.receive()) {
            if (!receivingRef.current) break;

            const eventType = event?.event_type || event?.type;

            if (eventType === "output.transcript.start") {
              transcripts.set(event.transcript_id, {
                source: event.source ?? "model",
                parts: [],
              });

              if ((event.source ?? "model") === "model") {
                queueOLEDExpression("thinking");
              }
            }

            else if (
              eventType === "output.transcript.delta" &&
              event.transcription_type !== "interim" &&
              event.text
            ) {
              transcripts.get(event.transcript_id)?.parts.push(event.text);
            }

            else if (eventType === "output.transcript.stop") {
              const entry = transcripts.get(event.transcript_id);

              if (entry) {
                const transcript = entry.parts.join("").trim();

                if (transcript) {
                  const role = entry.source === "model"
                    ? "assistant"
                    : "user";

                  try {
                    await saveVoiceTranscript(role, transcript);
                  } catch (memoryError) {
                    console.error(
                      "[FORGEBOT MEMORY] Could not save transcript:",
                      memoryError
                    );
                  }

                  if (entry.source === "model") {
                    const expression = expressionFromText(transcript);

                    queueOLEDExpression(expression);

                    console.log("[FORGEBOT VOICE]", transcript);
                  } else {
                    console.log("[FORGEBOT USER]", transcript);
                  }
                }

                transcripts.delete(event.transcript_id);
              }
            }

            else if (eventType === "interaction.requires_reconnection") {
              setStatus("ForgeBot needs to reconnect.");
            }

            else if (eventType === "error") {
              console.error("ForgeBot Live server error:", event.error);
              setStatus("ForgeBot voice reported an error.");
            }
          }
        } catch (error) {
          if (receivingRef.current) {
            console.error("ForgeBot voice error:", error);
            setStatus("Voice connection interrupted.");
            setConnected(false);
          }
        }
      })();

    } catch (error: any) {
      console.error("ForgeBot startup error:", error);

      setStatus(error?.message || "Could not connect to ForgeBot.");

      microphoneRef.current?.getTracks().forEach((track) => track.stop());
      microphoneRef.current = null;
    } finally {
      setBusy(false);
    }
  }

  function toggleVoice() {
    if (!microphoneRef.current || !sessionRef.current) return;

    const newMuted = !muted;

    microphoneRef.current.getAudioTracks().forEach((track) => {
      track.enabled = !newMuted;
    });

    setMuted(newMuted);

    setStatus(
      newMuted
        ? "ForgeBot is in standby. Session still connected."
        : "ForgeBot is listening."
    );
  }

  async function endSession() {
    receivingRef.current = false;

    try {
      if (sessionRef.current) {
        await sessionRef.current.complete();
      }
    } catch (error) {
      console.error("Disconnect error:", error);
    }

    sessionRef.current = null;

    microphoneRef.current?.getTracks().forEach((track) => track.stop());
    microphoneRef.current = null;

    setConnected(false);
    setMuted(false);
    setStatus("ForgeBot is offline");
  }

  const panelStyle: React.CSSProperties = {
    display: "block",
    width: "100%",
    boxSizing: "border-box",
    padding: "22px",
    margin: "20px 0",
    borderRadius: "16px",
    background: "#191522",
    border: "1px solid #7046a8",
    color: "#ffffff",
    textAlign: "center",
  };

  const buttonStyle: React.CSSProperties = {
    padding: "12px 20px",
    margin: "6px",
    borderRadius: "10px",
    border: "none",
    background: "#8147c8",
    color: "#ffffff",
    fontWeight: 700,
    fontSize: "14px",
    cursor: "pointer",
  };

  return (
    <section style={panelStyle}>
      <audio ref={audioRef} autoPlay playsInline />

      <div style={{ fontSize: "34px", marginBottom: "8px" }}>
        🎙️
      </div>

      <h2 style={{ margin: "0 0 8px", fontSize: "23px" }}>
        ForgeBot Voice
      </h2>

      <p style={{ color: "#c9b8df", margin: "0 0 18px" }}>
        {status}
      </p>

      {!connected ? (
        <button
          style={{
            ...buttonStyle,
            opacity: busy ? 0.6 : 1,
          }}
          onClick={startVoice}
          disabled={busy}
        >
          {busy ? "Connecting..." : "🎤 Start Voice"}
        </button>
      ) : (
        <>
          <button
            style={{
              ...buttonStyle,
              background: muted ? "#32865b" : "#8147c8",
            }}
            onClick={toggleVoice}
          >
            {muted ? "🎤 Turn On Voice" : "🔇 Turn Off Voice"}
          </button>

          <button
            style={{
              ...buttonStyle,
              background: "#a83248",
            }}
            onClick={endSession}
          >
            ⏹ End Session
          </button>
        </>
      )}

      <p style={{ fontSize: "12px", color: "#9989aa", marginTop: "14px" }}>
        Real-time voice powered by Gemini Live · OLED bridge enabled
      </p>
    </section>
  );
}
