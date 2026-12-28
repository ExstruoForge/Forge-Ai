import { useRef, useState } from "react";
import { GoogleGenAI, InteractionWebRTCTransport } from "@google/genai";
import type { SupabaseClient } from "@supabase/supabase-js";

interface ForgeBotVoiceProps {
  supabase: SupabaseClient;
}

export default function ForgeBotVoice({
  supabase,
}: ForgeBotVoiceProps) {
  const [status, setStatus] = useState("ForgeBot is offline");
  const [connected, setConnected] = useState(false);
  const [muted, setMuted] = useState(false);
  const [busy, setBusy] = useState(false);

  const audioRef = useRef<HTMLAudioElement>(null);
  const sessionRef = useRef<any>(null);
  const microphoneRef = useRef<MediaStream | null>(null);
  const receivingRef = useRef(false);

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
            conversation_id: "forgebot-default",
          },
        }
      );

      if (error) throw error;

      const interactionId = data?.interaction_id;
      const authToken = data?.auth_token;

      if (!interactionId || !authToken) {
        throw new Error("ForgeBot did not receive a Live connection token.");
      }

      const ai = new GoogleGenAI({
        apiKey: authToken,
        apiVersion: "v1beta",
      });

      const transport = new InteractionWebRTCTransport({
        mediaStream: microphone,
        audioElement: audioRef.current!,
      });

      const liveSession = await ai.interactions.connect(
        interactionId,
        {
          transport,
          api_version: "v1beta",
        },
        {
          timeout_ms: 30000,
        }
      );

      sessionRef.current = liveSession;

      setConnected(true);
      setStatus("ForgeBot is listening.");

      receivingRef.current = true;

      (async () => {
        try {
          for await (const event of liveSession.receive()) {
            if (!receivingRef.current) break;

            if (event?.type === "interaction.requires_reconnection") {
              setStatus("Reconnecting ForgeBot...");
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

      microphoneRef.current?.getTracks().forEach(track => track.stop());
      microphoneRef.current = null;
    } finally {
      setBusy(false);
    }
  }

  async function stopVoice() {
    receivingRef.current = false;

    try {
      if (sessionRef.current) {
        await sessionRef.current.complete();
      }
    } catch (error) {
      console.error("Disconnect error:", error);
    }

    sessionRef.current = null;

    microphoneRef.current?.getTracks().forEach(track => track.stop());
    microphoneRef.current = null;

    setConnected(false);
    setMuted(false);
    setStatus("ForgeBot is offline");
  }

  function toggleMute() {
    if (!sessionRef.current) return;

    const newMuted = !muted;

    sessionRef.current.transport.setAudioEnabled(!newMuted);

    setMuted(newMuted);
    setStatus(newMuted ? "Microphone muted" : "ForgeBot is listening.");
  }

  return (
    <div className="forgebot-voice">
      <audio ref={audioRef} autoPlay playsInline />

      <h2>ForgeBot</h2>

      <p>{status}</p>

      {!connected ? (
        <button onClick={startVoice} disabled={busy}>
          {busy ? "Connecting..." : "Start Voice"}
        </button>
      ) : (
        <>
          <button onClick={toggleMute}>
            {muted ? "Unmute Microphone" : "Mute Microphone"}
          </button>

          <button onClick={stopVoice}>
            Turn Off Voice
          </button>
        </>
      )}
    </div>
  );
}
