const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-forgebot-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Method not allowed" }),
      {
        status: 405,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }

  try {
    // Check ForgeBot's device key
    const deviceKey = Deno.env.get("FORGEBOT_DEVICE_KEY");

    if (!deviceKey || req.headers.get("x-forgebot-key") !== deviceKey) {
      return new Response(
        JSON.stringify({ error: "Unauthorized ForgeBot device" }),
        {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    // Get the user's message
    const body = await req.json();
    const message = body.message;

    if (typeof message !== "string" || !message.trim()) {
      return new Response(
        JSON.stringify({ error: "A message is required" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    if (message.length > 4000) {
      return new Response(
        JSON.stringify({ error: "Message is too long" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    // Get Groq API key from Supabase secrets
    const groqKey = Deno.env.get("GROQ_API_KEY");

    if (!groqKey) {
      throw new Error("GROQ_API_KEY is not configured");
    }

    // Send message to Groq
    const groqResponse = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${groqKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "openai/gpt-oss-120b",
          messages: [
            {
              role: "system",
              content:
                "You are ForgeAI, the AI assistant powering ForgeBot, a physical AI device. Be helpful, friendly, and concise. You are speaking through a small device, so keep responses reasonably short unless asked for detail.",
            },
            {
              role: "user",
              content: message.trim(),
            },
          ],
          max_completion_tokens: 1000,
          temperature: 0.7,
        }),
      },
    );

    const groqData = await groqResponse.json();

    if (!groqResponse.ok) {
      console.error("Groq API error:", groqData);

      return new Response(
        JSON.stringify({ error: "AI service request failed" }),
        {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const reply =
      groqData.choices?.[0]?.message?.content?.trim();

    if (!reply) {
      throw new Error("Groq returned an empty response");
    }

    // Send the AI response back to ForgeBot
    return new Response(
      JSON.stringify({ reply }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (error) {
    console.error("ForgeBot error:", error);

    return new Response(
      JSON.stringify({ error: "ForgeBot encountered a server error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
});
