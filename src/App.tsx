import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { supabase } from './supabase';

type Message = {
  role: 'user' | 'assistant';
  content: string;
};

export default function App() {
  const [message, setMessage] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);

  async function sendMessage() {
    if (!message.trim() || loading) return;

    const userMessage: Message = {
      role: 'user',
      content: message.trim()
    };

    const updated = [...messages, userMessage];

    setMessages(updated);
    setMessage('');
    setLoading(true);

    try {
      const { data, error } = await supabase.functions.invoke(
        'forge-chat',
        { body: { messages: updated } }
      );

      if (error) throw error;

      const reply = data?.choices?.[0]?.message?.content;

      if (!reply) throw new Error('Forge returned an empty response.');

      setMessages([
        ...updated,
        { role: 'assistant', content: reply }
      ]);
    } catch (error) {
      setMessages([
        ...updated,
        {
          role: 'assistant',
          content: 'I could not connect. Please check the Forge AI backend.'
        }
      ]);
      console.error(error);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="app">
      <header>
        <h1>FORGE AI</h1>
        <p>FACIENDO DISCIMUS</p>
      </header>

      <section className="chat">
        {messages.map((msg, index) => (
          <div className={msg.role} key={index}>
            {msg.role === 'assistant' ? (
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {msg.content}
              </ReactMarkdown>
            ) : (
              msg.content
            )}
          </div>
        ))}

        {loading && <div className="assistant">Forge is thinking...</div>}
      </section>

      <footer>
        <input
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
          placeholder="Message Forge AI..."
        />
        <button onClick={sendMessage} disabled={loading}>Send</button>
      </footer>
    </main>
  );
}
