import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} from "@whiskeysockets/baileys";
import { GoogleGenAI } from "@google/genai";
import pino from "pino";
import readline from "node:readline";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
if (!GEMINI_API_KEY) {
  console.error("Missing GEMINI_API_KEY environment variable");
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
const logger = pino({ level: "silent" });

// Phone number for pairing code (optional): e.g. 94760032632 (no + sign)
const PAIR_PHONE = (process.env.PAIR_PHONE || "").replace(/\D/g, "");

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

async function generatePosReply(lang, userText) {
  const langLabel = lang === "si" ? "Sinhala script" : lang === "ta" ? "Tamil script" : "English";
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
  const { state, saveCreds } = await useMultiFileAuthState("./auth_info_baileys");
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger,
    printQRInTerminal: !PAIR_PHONE
  });

  sock.ev.on("creds.update", saveCreds);

  if (PAIR_PHONE && !state.creds.registered) {
    setTimeout(async () => {
      try {
        const cleanNum = PAIR_PHONE.startsWith("0")
          ? "94" + PAIR_PHONE.slice(1)
          : PAIR_PHONE;
        const code = await sock.requestPairingCode(cleanNum);
        console.log(`\nPAIRING CODE (${cleanNum}): ${code}\n`);
      } catch (err) {
        console.error("Failed to request pairing code:", err);
      }
    }, 3000);
  }

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === "open") {
      console.log("WhatsApp POS Bot connected and ready!");
    } else if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = code !== DisconnectReason.loggedOut;
      console.log("Connection closed. Reconnecting:", shouldReconnect, "Code:", code);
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
        if (!isPosRelated(text) && !["hi", "hello", "hey", "menu"].includes(text.toLowerCase())) {
          continue;
        }
        session = { lang: null };
        userSessions.set(jid, session);
        await sock.sendMessage(jid, { text: LANGUAGE_PROMPT.trim() });
        continue;
      }

      if (!session.lang) {
        if (text === "1" || text.toLowerCase().includes("sinhala") || text.includes("සිංහල")) {
          session.lang = "si";
        } else if (text === "2" || text.toLowerCase().includes("english")) {
          session.lang = "en";
        } else if (text === "3" || text.toLowerCase().includes("tamil") || text.includes("தமிழ்")) {
          session.lang = "ta";
        } else {
          await sock.sendMessage(jid, { text: LANGUAGE_PROMPT.trim() });
          continue;
        }
        await sock.sendMessage(jid, { text: MENUS[session.lang] });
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
        continue;
      }

      if (!isPosRelated(text)) {
        continue;
      }

      try {
        const reply = await generatePosReply(session.lang, text);
        await sock.sendMessage(jid, { text: reply });
      } catch (err) {
        console.error("Gemini error:", err);
        await sock.sendMessage(jid, { text: MENUS[session.lang] });
      }
    }
  });
}

(async () => {
  if (!PAIR_PHONE) {
    const inputNum = await askTerminal(
      "Enter WhatsApp number for Pairing Code (e.g. 947XXXXXXXX) or press Enter for QR: "
    );
    if (inputNum) {
      process.env.PAIR_PHONE = inputNum.replace(/\D/g, "");
    }
  }
  await startBot();
})();
