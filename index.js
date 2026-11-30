import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} from "@whiskeysockets/baileys";
import { GoogleGenAI } from "@google/genai";
import { createClient } from "@supabase/supabase-js";
import qrcode from "qrcode-terminal";
import pino from "pino";
import http from "http";
import readline from "node:readline";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "";
const PORT = Number(process.env.PORT || 3000);

if (!GEMINI_API_KEY) {
  console.error("Missing GEMINI_API_KEY environment variable");
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
const supabase =
  SUPABASE_URL && SUPABASE_ANON_KEY
    ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
    : null;

const logger = pino({ level: "silent" });

// Optional phone number for pairing code (without +), e.g. 94760032632
let PAIR_PHONE = (process.env.PAIR_PHONE || "").replace(/\D/g, "");

const POS_CATALOG = `
POS Software & Hardware Pricing (Sri Lanka):
1. Lifetime POS (Local storage, no database): Rs. 15,000
2. POS with Database: Rs. 30,000
3. Full Hardware Set: Rs. 70,000
4. Used USB Barcode Scanner: Rs. 9,000
5. 80mm POS Printer: Rs. 15,000
Support / Representative Contact: 0760032632 (iadcomputee eheliyagoda)
`;

const LANGUAGE_PROMPT = `
Please select your preferred language / භාෂාව තෝරන්න / மொழியைத் தேர்ந்தெடுக்கவும்:
1. සිංහල (Sinhala)
2. English
3. தமிழ் (Tamil)
`;

const MENUS = {
  si: `සිංහල තෝරා ගැනීම සාර්ථකයි! කරුණාකර අංකයක් තෝරන්න:
1. POS Packages & Prices (Rs. 15,000 - Rs. 70,000)
2. POS Hardware (Scanner Rs. 9,000 / 80mm Printer Rs. 15,000)
3. Combo / Custom Price Calculation
4. Talk to Representative / Call (0760032632)`,

  en: `English selected! Please choose an option (1-4):
1. POS Packages & Prices (Rs. 15,000 - Rs. 70,000)
2. POS Hardware (Scanner Rs. 9,000 / 80mm Printer Rs. 15,000)
3. Combo / Custom Price Calculation
4. Talk to Representative / Call (0760032632)`,

  ta: `தமிழ் தேர்ந்தெடுக்கப்பட்டது! தயவுசெய்து ஒரு எண்ணைத் தேர்ந்தெடுக்கவும் (1-4):
1. POS Packages & Prices (Rs. 15,000 - Rs. 70,000)
2. POS Hardware (Scanner Rs. 9,000 / 80mm Printer Rs. 15,000)
3. Combo / Custom Price Calculation
4. Talk to Representative / Call (0760032632)`
};

const userSessions = new Map();
let isStarting = false;

http
  .createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("WhatsApp POS Bot is running");
  })
  .listen(PORT, () => {
    console.log(`Health server listening on port ${PORT}`);
  });

function askTerminal(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function isPosRelated(text) {
  const q = text.toLowerCase();
  const keywords = [
    "pos", "bill", "billing", "price", "prices", "cost", "rs", "lkr",
    "scanner", "barcode", "printer", "80mm", "hardware", "database",
    "lifetime", "combo", "package", "demo", "support", "call", "agent",
    "representative", "1", "2", "3", "4", "si", "en", "ta",
    "සිංහල", "தமிழ்", "පොස්", "බිල්", "මිල", "ස්කෑනර්", "ප්‍රින්ටර්"
  ];
  return keywords.some((k) => q.includes(k));
}

async function logInquiryToSupabase(jid, messageText, replyText, lang) {
  if (!supabase) return;
  try {
    await supabase.from("whatsapp_inquiries").insert([
      {
        jid,
        lang: lang || "unknown",
        message: messageText,
        reply: replyText
      }
    ]);
  } catch {
    // Ignore table/network logging errors so bot replies are never blocked
  }
}

async function generatePosReply(lang, userText) {
  const langLabel =
    lang === "si" ? "Sinhala script" : lang === "ta" ? "Tamil script" : "English";

  const prompt = `
You are the sales and support assistant for POS software and hardware in Sri Lanka.
Reply strictly in ${langLabel}. Keep replies clear, helpful, and concise for WhatsApp.
Only answer POS software, POS hardware, pricing, or representative handoff questions using the exact prices below. Never invent prices.
If the user asks for multiple items or combos, calculate the exact total accurately in Rs.

${POS_CATALOG}

Customer message: ${userText}
`;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: prompt
  });

  return response.text || MENUS[lang];
}

async function startBot() {
  if (isStarting) return;
  isStarting = true;

  try {
    const { state, saveCreds } = await useMultiFileAuthState("./auth_info_baileys");
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
      version,
      auth: state,
      logger,
      browser: ["Ubuntu", "Chrome", "20.0.04"]
    });

    sock.ev.on("creds.update", saveCreds);

    let pairingRequested = false;

    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr && !PAIR_PHONE) {
        console.log("\nScan this QR code in WhatsApp -> Linked Devices:\n");
        qrcode.generate(qr, { small: true });
      }

      if (
        (connection === "connecting" || qr) &&
        PAIR_PHONE &&
        !state.creds.registered &&
        !pairingRequested
      ) {
        pairingRequested = true;
        setTimeout(async () => {
          try {
            const cleanNum = PAIR_PHONE.startsWith("0")
              ? "94" + PAIR_PHONE.slice(1)
              : PAIR_PHONE;
            const code = await sock.requestPairingCode(cleanNum);
            console.log(`\n=== PAIRING CODE (${cleanNum}): ${code} ===\n`);
          } catch (err) {
            pairingRequested = false;
            console.error("Pairing code error:", err?.message || err);
          }
        }, 2500);
      }

      if (connection === "open") {
        isStarting = false;
        console.log("WhatsApp POS Bot connected successfully!");
      } else if (connection === "close") {
        isStarting = false;
        pairingRequested = false;
        const errObj = lastDisconnect?.error;
        const statusCode = errObj?.output?.statusCode || errObj?.statusCode;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
        console.log(
          "Connection closed. statusCode:",
          statusCode,
          "Reconnecting:",
          shouldReconnect,
          errObj?.message || ""
        );
        if (shouldReconnect) {
          setTimeout(() => startBot(), 3000);
        }
      }
    });

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify") return;

      for (const msg of messages) {
        if (!msg.message || msg.key.fromMe) continue;
        const jid = msg.key.remoteJid;
        if (!jid || jid.endsWith("@g.us") || jid === "status@broadcast") continue;

        const text = (
          msg.message.conversation ||
          msg.message.extendedTextMessage?.text ||
          ""
        ).trim();

        if (!text) continue;

        let session = userSessions.get(jid);
        if (!session) {
          if (
            !isPosRelated(text) &&
            !["hi", "hello", "hey", "menu"].includes(text.toLowerCase())
          ) {
            continue;
          }
          session = { lang: null };
          userSessions.set(jid, session);
          const promptText = LANGUAGE_PROMPT.trim();
          await sock.sendMessage(jid, { text: promptText });
          await logInquiryToSupabase(jid, text, promptText, null);
          continue;
        }

        if (!session.lang) {
          if (
            text === "1" ||
            text.toLowerCase().includes("sinhala") ||
            text.includes("සිංහල")
          ) {
            session.lang = "si";
          } else if (text === "2" || text.toLowerCase().includes("english")) {
            session.lang = "en";
          } else if (
            text === "3" ||
            text.toLowerCase().includes("tamil") ||
            text.includes("தமிழ்")
          ) {
            session.lang = "ta";
          } else {
            await sock.sendMessage(jid, { text: LANGUAGE_PROMPT.trim() });
            continue;
          }
          const menuText = MENUS[session.lang];
          await sock.sendMessage(jid, { text: menuText });
          await logInquiryToSupabase(jid, text, menuText, session.lang);
          continue;
        }

        if (text === "4") {
          const handoffMsg =
            session.lang === "si"
              ? "අපගේ නියෝජිතයෙකු සමඟ සම්බන්ධ වීමට කරුණාකර 0760032632 අමතන්න හෝ ඔබගේ POS අවශ්‍යතාව මෙහි එවන්න."
              : session.lang === "ta"
              ? "எங்கள் பிரதிநிதியைத் தொடர்பு கொள்ள 0760032632 எண்ணை அழைக்கவும் அல்லது உங்கள் POS தேவையை இங்கே அனுப்பவும்."
              : "To speak with a representative or call, please call 0760032632 or leave your POS requirement here.";
          await sock.sendMessage(jid, { text: handoffMsg });
          await logInquiryToSupabase(jid, text, handoffMsg, session.lang);
          continue;
        }

        if (!isPosRelated(text)) {
          continue;
        }

        try {
          const reply = await generatePosReply(session.lang, text);
          await sock.sendMessage(jid, { text: reply });
          await logInquiryToSupabase(jid, text, reply, session.lang);
        } catch (err) {
          console.error("Gemini error:", err?.message || err);
          await sock.sendMessage(jid, { text: MENUS[session.lang] });
        }
      }
    });
  } catch (err) {
    isStarting = false;
    console.error("startBot error:", err?.message || err);
    setTimeout(() => startBot(), 4000);
  }
}

(async () => {
  if (!PAIR_PHONE) {
    const inputNum = await askTerminal(
      "Enter WhatsApp number for Pairing Code (e.g. 947XXXXXXXX) or press Enter for QR: "
    );
    if (inputNum) {
      PAIR_PHONE = inputNum.replace(/\D/g, "");
    }
  }
  await startBot();
})();
