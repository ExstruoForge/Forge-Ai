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
const AUTONOMY_DELAY = 60_000;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
  const [sessionActive, setSessionActive] = useState(false);
  const [microphoneOn, setMicrophoneOn] = useState(false);
  const [busy, setBusy] = useState(false);

  const audioRef = useRef<HTMLAudioElement>(null);

  const sessionRef = useRef<any>(null);
  const aiRef = useRef<GoogleGenAI | null>(null);
  const transportRef = useRef<InteractionWebRTCTransport | null>(null);
  const interactionIdRef = useRef<string | null>(null);

  const microphoneRef = useRef<MediaStream | null>(null);

  const receivingRef = useRef(false);
  const sessionActiveRef = useRef(false);

  const autonomyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autonomyPendingRef = useRef(false);
  const autonomyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const bridgeQueueRef = useRef<Promise<void>>(Promise.resolve());

  async function saveVoiceTranscript(
    role: "user" | "assistant",
    content: string
  ) {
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

        console.log("[FORGEBOT OLED]", expression);
      })
      .catch((error) => {
        console.error("[FORGEBOT OLED] Error:", error);
      });
  }

  function clearAutonomyTimer() {
    if (autonomyTimerRef.current) {
      clearTimeout(autonomyTimerRef.current);
      autonomyTimerRef.current = null;
    }
  }

  function scheduleAutonomy() {
    clearAutonomyTimer();

    if (!sessionActiveRef.current) return;

    autonomyTimerRef.current = setTimeout(async () => {
      if (!sessionActiveRef.current || !sessionRef.current) return;

      if (autonomyPendingRef.current) {
        scheduleAutonomy();
        return;
      }

      autonomyPendingRef.current = true;

      console.log("[FORGEBOT AUTONOMY] Thinking of something to say...");

      try {
        await sessionRef.current.send({
          event_type: "input",
          content: [
            {
              type: "text",
              text: `
AUTONOMOUS CONVERSATION OPPORTUNITY:

You are ForgeBot. You have your own conversational personality.

You may initiate a conversation without waiting for the user to speak.

Consider the recent conversation, your relationship with the user,
your interests, and anything interesting you genuinely want to ask.

If you have something worthwhile:
- Start speaking naturally.
- Ask one interesting question OR share one relevant observation.
- Be curious, friendly, and spontaneous.
- Sound like a real conversational companion.
- Do not mention timers, scheduled prompts, or autonomous checks.
- Avoid generic greetings and repetitive questions.

You are allowed to initiate conversations even when the microphone is muted.

Do not interrupt an ongoing conversation.
Do not invent events or pretend you know what the user is doing.
Avoid unnecessary chatter.
`
            }
          ]
        });

        console.log("[FORGEBOT AUTONOMY] Prompt sent.");

        if (autonomyResetRef.current) {
          clearTimeout(autonomyResetRef.current);
        }

        autonomyResetRef.current = setTimeout(() => {
          autonomyPendingRef.current = false;
          scheduleAutonomy();
        }, 90_000);

      } catch (error) {
        console.error("[FORGEBOT AUTONOMY] Error:", error);
        autonomyPendingRef.current = false;
        scheduleAutonomy();
      }
    }, AUTONOMY_DELAY);
  }

  function markActivity() {
    if (autonomyPendingRef.current) {
      autonomyPendingRef.current = false;
    }

    if (autonomyResetRef.current) {
      clearTimeout(autonomyResetRef.current);
      autonomyResetRef.current = null;
    }

    scheduleAutonomy();
  }

  async function runReceiveLoop(initialSession: any) {
    let activeSession = initialSession;
    const transcripts = new Map<string, TranscriptEntry>();

    while (receivingRef.current && sessionActiveRef.current) {
      let reconnectRequested = false;

      try {
        for await (const event of activeSession.receive()) {
          if (!receivingRef.current || !sessionActiveRef.current) break;

          const eventType = event?.event_type || event?.type;

          if (eventType === "output.transcript.start") {
            transcripts.set(event.transcript_id, {
              source: event.source ?? "model",
              parts: [],
            });

            markActivity();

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
                    "[FORGEBOT MEMORY] Could not save:",
                    memoryError
                  );
                }

                if (entry.source === "model") {
                  queueOLEDExpression(expressionFromText(transcript));

                  console.log("[FORGEBOT VOICE]", transcript);
                } else {
                  console.log("[FORGEBOT USER]", transcript);
                }
              }

              transcripts.delete(event.transcript_id);
              markActivity();
            }
          }

          else if (eventType === "interaction.requires_reconnection") {
            console.log("[FORGEBOT] Gemini requested reconnection.");
            setStatus("Maintaining ForgeBot connection...");
            reconnectRequested = true;
            break;
          }

          else if (eventType === "error") {
            console.error("[FORGEBOT LIVE ERROR]", event.error);
            setStatus("ForgeBot encountered a voice error.");
          }
        }

        if (!receivingRef.current || !sessionActiveRef.current) {
          break;
        }

        if (!reconnectRequested) {
          break;
        }

        activeSession.detach();

        await sleep(500);

        if (
          !aiRef.current ||
          !transportRef.current ||
          !interactionIdRef.current
        ) {
          throw new Error("Missing reconnection information.");
        }

        activeSession = await aiRef.current.interactions.connect(
          interactionIdRef.current,
          {
            transport: transportRef.current,
            api_version: "v1beta",
          },
          {
            timeout_ms: 30000,
          }
        );

        sessionRef.current = activeSession;

        console.log("[FORGEBOT] Existing interaction reconnected.");

        setStatus(
          microphoneRef.current?.getAudioTracks().some((t) => t.enabled)
            ? "ForgeBot is listening."
            : "ForgeBot is in autonomous standby."
        );

      } catch (error) {
        console.error("[FORGEBOT RECEIVE ERROR]", error);

        if (!receivingRef.current || !sessionActiveRef.current) break;

        setStatus("Connection interrupted. Trying to reconnect...");

        try {
          activeSession.detach();
        } catch {}

        await sleep(3000);

        try {
          if (
            !aiRef.current ||
            !transportRef.current ||
            !interactionIdRef.current
          ) {
            throw new Error("Missing reconnection information.");
          }

          activeSession = await aiRef.current.interactions.connect(
            interactionIdRef.current,
            {
              transport: transportRef.current,
              api_version: "v1beta",
            },
            {
              timeout_ms: 30000,
            }
          );

          sessionRef.current = activeSession;
        } catch (reconnectError) {
          console.error("[FORGEBOT RECONNECT FAILED]", reconnectError);
          break;
        }
      }
    }

    if (sessionActiveRef.current && receivingRef.current) {
      sessionActiveRef.current = false;
      receivingRef.current = false;

      clearAutonomyTimer();

      setSessionActive(false);
      setMicrophoneOn(false);
      setStatus("ForgeBot connection ended. Start Voice to reconnect.");
    }
  }

  async function startVoice() {
    if (busy) return;

    // Existing session: simply reactivate microphone.
    if (sessionActiveRef.current && microphoneRef.current) {
      microphoneRef.current.getAudioTracks().forEach((track) => {
        track.enabled = true;
      });

      setMicrophoneOn(true);
      setStatus("ForgeBot is listening.");
      return;
    }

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

      aiRef.current = ai;
      transportRef.current = transport;
      interactionIdRef.current = data.interaction_id;

      sessionRef.current = liveSession;

      receivingRef.current = true;
      sessionActiveRef.current = true;

      autonomyPendingRef.current = false;

      setSessionActive(true);
      setMicrophoneOn(true);
      setStatus("ForgeBot is listening.");

      scheduleAutonomy();

      runReceiveLoop(liveSession);

    } catch (error: any) {
      console.error("[FORGEBOT STARTUP ERROR]", error);

      setStatus(error?.message || "Could not connect to ForgeBot.");

      microphoneRef.current?.getTracks().forEach((track) => track.stop());
      microphoneRef.current = null;

      sessionRef.current = null;
      sessionActiveRef.current = false;
      receivingRef.current = false;

      setSessionActive(false);
      setMicrophoneOn(false);

    } finally {
      setBusy(false);
    }
  }

  function toggleMicrophone() {
    if (!microphoneRef.current || !sessionActiveRef.current) return;

    const newState = !microphoneOn;

    microphoneRef.current.getAudioTracks().forEach((track) => {
      track.enabled = newState;
    });

    setMicrophoneOn(newState);

    setStatus(
      newState
        ? "ForgeBot is listening."
        : "ForgeBot is in autonomous standby."
    );
  }

  function enterStandby() {
    if (!sessionActiveRef.current || !microphoneRef.current) return;

    microphoneRef.current.getAudioTracks().forEach((track) => {
      track.enabled = false;
    });

    setMicrophoneOn(false);

    setStatus("ForgeBot is thinking and can speak autonomously.");

    console.log("[FORGEBOT] Autonomous standby activated.");
  }

  async function disconnectCompletely() {
    clearAutonomyTimer();

    if (autonomyResetRef.current) {
      clearTimeout(autonomyResetRef.current);
      autonomyResetRef.current = null;
    }

    receivingRef.current = false;
    sessionActiveRef.current = false;
    autonomyPendingRef.current = false;

    try {
      if (sessionRef.current) {
        await sessionRef.current.complete();
      }
    } catch (error) {
      console.error("[FORGEBOT DISCONNECT]", error);
    }

    try {
      sessionRef.current?.detach();
    } catch {}

    sessionRef.current = null;
    aiRef.current = null;
    transportRef.current = null;
    interactionIdRef.current = null;

    microphoneRef.current?.getTracks().forEach((track) => track.stop());
    microphoneRef.current = null;

    setSessionActive(false);
    setMicrophoneOn(false);
    setStatus("ForgeBot is offline.");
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

      {!sessionActive ? (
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
              background: microphoneOn ? "#8147c8" : "#32865b",
            }}
            onClick={toggleMicrophone}
          >
            {microphoneOn ? "🔇 Mute Microphone" : "🎤 Resume Microphone"}
          </button>

          {microphoneOn && (
            <button
              style={{
                ...buttonStyle,
                background: "#a83248",
              }}
              onClick={enterStandby}
            >
              🧠 Enter Autonomous Standby
            </button>
          )}

          <button
            style={{
              ...buttonStyle,
              background: "#55515e",
            }}
            onClick={disconnectCompletely}
          >
            ⏹ Disconnect Completely
          </button>
        </>
      )}

      <p style={{ fontSize: "12px", color: "#9989aa", marginTop: "14px" }}>
        Gemini Live · Autonomous personality · Persistent memory · OLED bridge
      </p>
    </section>
  );
}
