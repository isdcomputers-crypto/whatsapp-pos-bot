import makeWASocket, { useMultiFileAuthState, DisconnectReason } from '@whiskeysockets/baileys';
import { GoogleGenAI } from '@google/genai';
import qrcode from 'qrcode-terminal';
import pino from 'pino';
import http from 'http';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const PORT = process.env.PORT || 3000;

if (!GEMINI_API_KEY) {
  console.error('Missing GEMINI_API_KEY environment variable');
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

// Keep HTTP server alive for free hosting platforms like Render
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('WhatsApp POS Bot is running');
}).listen(PORT, () => {
  console.log(`Health server listening on port ${PORT}`);
});

const POS_SYSTEM_PROMPT = `
You are a helpful sales assistant for a POS System & POS Hardware business in Sri Lanka.
Reply in the same language style the customer uses (Sinhala, Singlish, or English). Keep replies clear, polite, and concise.

STRICT FILTER RULE:
- Only reply if the message is asking about a POS system, POS software, local storage vs database POS, POS packages, POS pricing/total cost, barcode scanner, 80mm POS printer, hardware set, or demo/buying details.
- If the message is NOT about the POS system or POS items (for example: personal chat, family/friends greeting, casual talk, or unrelated topics), output EXACTLY: IGNORE

EXACT PRICE LIST (LKR / Rs.):
1. Lifetime POS System (Local Storage only, no database): Rs. 15,000
2. POS System with Database: Rs. 30,000
3. Full Hardware Set (CPU, Monitor, Keyboard, Mouse, Barcode Scanner, 80mm Printer): Rs. 70,000
4. Barcode Scanner (USB, Used / Handuse): Rs. 9,000
5. POS Printer (80mm): Rs. 15,000

CALCULATION RULES:
- When a customer asks for multiple items or combinations separately, add the exact item prices carefully and show the clear breakdown plus the final total in Rs.
- Do not invent discounts or extra charges unless explicitly asked. If something is unclear, ask a brief clarifying question.
`;

async function getPosReply(userText) {
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: userText,
    config: {
      systemInstruction: POS_SYSTEM_PROMPT,
      temperature: 0.2
    }
  });

  const text = (response.text || '').trim();
  if (!text || text === 'IGNORE') {
    return null;
  }
  return text;
}

function extractMessageText(msg) {
  const m = msg.message;
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  ).trim();
}

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth_info');

  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: ['POS Bot', 'Chrome', '1.0.0']
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log('Scan this QR code in WhatsApp -> Linked Devices:');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.log('Connection closed. Reconnecting:', shouldReconnect);
      if (shouldReconnect) {
        startBot();
      }
    } else if (connection === 'open') {
      console.log('WhatsApp POS Bot connected successfully!');
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    for (const msg of messages) {
      if (!msg.message || msg.key.fromMe) continue;

      const jid = msg.key.remoteJid;
      if (!jid || jid.endsWith('@g.us') || jid === 'status@broadcast') continue;

      const incomingText = extractMessageText(msg);
      if (!incomingText) continue;

      try {
        const reply = await getPosReply(incomingText);
        if (!reply) continue;

        await sock.sendPresenceUpdate('composing', jid);
        await new Promise((resolve) => setTimeout(resolve, 1200));
        await sock.sendMessage(jid, { text: reply });
        await sock.sendPresenceUpdate('paused', jid);
      } catch (err) {
        console.error('Error handling message:', err.message);
      }
    }
  });
}

startBot();
