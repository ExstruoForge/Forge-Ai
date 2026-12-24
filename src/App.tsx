import { useState } from 'react';

export default function App() {
  const [message, setMessage] = useState('');
  const [messages, setMessages] = useState<{ role: string; content: string }[]>([]);

  function sendMessage() {
    if (!message.trim()) return;

    setMessages([
      ...messages,
      { role: 'user', content: message }
    ]);

    setMessage('');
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
            {msg.content}
          </div>
        ))}
      </section>

      <footer>
        <input
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
          placeholder="Message Forge AI..."
        />
        <button onClick={sendMessage}>Send</button>
      </footer>
    </main>
  );
}
