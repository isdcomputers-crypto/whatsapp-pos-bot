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

let PAIR_PHONE = (process.env.PAIR_PHONE || "").replace(/\D/g, "");

const POS_CATALOG = `
POS Software & Hardware Pricing (Sri Lanka):
- Lifetime POS (Local storage, no database): Rs. 15,000
- POS with Database: Rs. 30,000
- Full Hardware Set: Rs. 70,000
- Used USB Barcode Scanner: Rs. 9,000
- 80mm POS Printer: Rs. 15,000
Business & Representative Contact: 0760032632 (iadcomputee eheliyagoda)
`;

const LANGUAGE_PROMPT = `
Please select your preferred language / භාෂාව තෝරන්න / மொழியைத் தேர்ந்தெடுக்கவும்:
1. සිංහල (Sinhala)
2. English
3. தமிழ் (Tamil)
`;

const MENUS = {
  si: `සිංහල තෝරා ගැනීම සාර්ථකයි! කරුණාකර අංකයක් තෝරන්න (නැතහොත් ඔබගේ POS අවශ්‍යතාව ලියන්න):
1. POS Packages & Prices (Rs. 15,000 – Rs. 70,000)
2. POS Hardware (Scanner Rs. 9,000 / 80mm Printer Rs. 15,000)
3. Combo / Custom Price Calculation
4. Talk to Representative / Call (0760032632)
0. Change Language / භාෂාව වෙනස් කරන්න`,

  en: `English selected! Please choose an option (1-4) or type your POS inquiry:
1. POS Packages & Prices (Rs. 15,000 – Rs. 70,000)
2. POS Hardware (Scanner Rs. 9,000 / 80mm Printer Rs. 15,000)
3. Combo / Custom Price Calculation
4. Talk to Representative / Call (0760032632)
0. Change Language`,

  ta: `தமிழ் தேர்ந்தெடுக்கப்பட்டது! ஒரு எண்ணைத் தேர்ந்தெடுக்கவும் (1-4) அல்லது உங்கள் POS கேள்வியை எழுதவும்:
1. POS Packages & Prices (Rs. 15,000 – Rs. 70,000)
2. POS Hardware (Scanner Rs. 9,000 / 80mm Printer Rs. 15,000)
3. Combo / Custom Price Calculation
4. Talk to Representative / Call (0760032632)
0. Change Language`
};

const PACKAGE_REPLIES = {
  si: `POS Software & Packages (Sri Lanka):
• Lifetime POS (Local storage, no database): Rs. 15,000
• POS with Database: Rs. 30,000
• Full Hardware Set: Rs. 70,000

Combo එකක් හෝ වෙනත් විස්තරයක් අවශ්‍ය නම් '3' එවන්න හෝ කෙලින්ම type කරන්න. (Menu සඳහා 'menu')`,

  en: `POS Software & Packages (Sri Lanka):
• Lifetime POS (Local storage, no database): Rs. 15,000
• POS with Database: Rs. 30,000
• Full Hardware Set: Rs. 70,000

Send '3' or type your items for a combo/custom price total. (Type 'menu' to return)`,

  ta: `POS Software & Packages (Sri Lanka):
• Lifetime POS (Local storage, no database): Rs. 15,000
• POS with Database: Rs. 30,000
• Full Hardware Set: Rs. 70,000

Combo அல்லது மொத்த விலைக்கு '3' அனுப்பவும் அல்லது items எழுதவும். (Menu-க்கு 'menu')`
};

const HARDWARE_REPLIES = {
  si: `POS Hardware Prices (Sri Lanka):
• Used USB Barcode Scanner: Rs. 9,000
• 80mm POS Printer: Rs. 15,000
• Full Hardware Set: Rs. 70,000

Combo එකක් හදන්න අවශ්‍ය නම් '3' එවන්න. (Menu සඳහා 'menu')`,

  en: `POS Hardware Prices (Sri Lanka):
• Used USB Barcode Scanner: Rs. 9,000
• 80mm POS Printer: Rs. 15,000
• Full Hardware Set: Rs. 70,000

Send '3' to calculate a combo total. (Type 'menu' to return)`,

  ta: `POS Hardware Prices (Sri Lanka):
• Used USB Barcode Scanner: Rs. 9,000
• 80mm POS Printer: Rs. 15,000
• Full Hardware Set: Rs. 70,000

Combo மொத்தத் தொகைக்கு '3' அனுப்பவும். (Menu-க்கு 'menu')`
};

const COMBO_PROMPTS = {
  si: `Combo / Custom Price Calculation:
ඔබට අවශ්‍ය items සඳහන් කරන්න (උදා: "POS with Database + 80mm POS Printer + Used USB Barcode Scanner" හෝ "Lifetime POS + Scanner"). මම නිවැරදි මුළු මිල ගණනය කර දෙන්නම්.`,

  en: `Combo / Custom Price Calculation:
Please list the items you want (e.g., "POS with Database + 80mm POS Printer + Used USB Barcode Scanner" or "Lifetime POS + Scanner") and I will calculate the exact total in Rs.`,

  ta: `Combo / Custom Price Calculation:
உங்களுக்கு தேவையான items குறிப்பிடவும் (எ.கா: "POS with Database + 80mm POS Printer + Used USB Barcode Scanner"). மொத்த தொகையை Rs. இல் கணக்கிட்டு தருகிறேன்.`
};

const HANDOFF_REPLIES = {
  si: `නියෝජිතයෙකු සමඟ සම්බන්ධ වීමට:
📞 Call / WhatsApp: 0760032632 (iadcomputee eheliyagoda)
ඔබගේ නම, ව්‍යාපාරයේ නම සහ අවශ්‍ය POS/Hardware විස්තර මෙහි එවන්න; අපි ඉක්මනින් සම්බන්ධ වෙන්නම්.`,

  en: `To speak with a representative or call:
📞 Call / WhatsApp: 0760032632 (iadcomputee eheliyagoda)
You can also send your name, shop/business name, and POS/hardware requirement right here.`,

  ta: `பிரதிநிதியைத் தொடர்பு கொள்ள அல்லது அழைக்க:
📞 Call / WhatsApp: 0760032632 (iadcomputee eheliyagoda)
உங்கள் பெயர், கடை/நிறுவனப் பெயர் மற்றும் POS/Hardware தேவையை இங்கே அனுப்பலாம்.`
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
    "pos", "bill", "billing", "price", "prices", "cost", "rs", "lkr", "total",
    "scanner", "barcode", "printer", "80mm", "hardware", "database", "db",
    "lifetime", "local", "combo", "package", "packages", "demo", "support",
    "call", "agent", "representative", "contact", "number", "menu", "lang",
    "1", "2", "3", "4", "0", "plus", "+", "with", "and",
    "සිංහල", "தமிழ்", "පොස්", "බිල්", "මිල", "ස්කෑනර්", "ප්‍රින්ටර්", "කීයද", "ගාණ"
  ];
  return keywords.some((k) => q.includes(k));
}

function calculateDeterministicTotal(text) {
  const q = text.toLowerCase();
  let total = 0;
  const matched = [];

  if (q.includes("full hardware")) {
    total += 70000;
    matched.push("Full Hardware Set (Rs. 70,000)");
  } else {
    if (q.includes("lifetime")) {
      total += 15000;
      matched.push("Lifetime POS (Rs. 15,000)");
    } else if (q.includes("database") || q.includes("db")) {
      total += 30000;
      matched.push("POS with Database (Rs. 30,000)");
    } else if (q.includes("pos") && !q.includes("printer")) {
      // Only add standalone POS if no specific package named
    }

    if (q.includes("scanner") || q.includes("barcode")) {
      total += 9000;
      matched.push("Used USB Barcode Scanner (Rs. 9,000)");
    }
    if (q.includes("printer") || q.includes("80mm")) {
      total += 15000;
      matched.push("80mm POS Printer (Rs. 15,000)");
    }
  }

  return total > 0 ? { total, matched } : null;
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
    // Ignore logging errors so bot flow never stops
  }
}

async function generatePosReply(lang, userText) {
  const calc = calculateDeterministicTotal(userText);
  const calcHint = calc
    ? `\nCalculated item breakdown: ${calc.matched.join(", ")} = Total Rs. ${calc.total.toLocaleString("en-US")}`
    : "";

  const langLabel =
    lang === "si" ? "Sinhala script" : lang === "ta" ? "Tamil script" : "English";

  const prompt = `
You are the WhatsApp sales and support assistant for POS software and hardware in Sri Lanka.
Reply strictly in ${langLabel}. Be clear, concise, and helpful.
Use ONLY these exact prices and details:
${POS_CATALOG}
${calcHint}

Rules:
- If items/combos are requested, state each item's price and the exact total in Rs.
- Never invent prices or discounts.
- End briefly with how to order or call 0760032632, or type 'menu'.

Customer message: ${userText}
`;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt
    });
    if (response?.text?.trim()) {
      return response.text.trim();
    }
  } catch (err) {
    console.error("Gemini error:", err?.message || err);
  }

  // Fallback if Gemini API fails: still give a real answer instead of repeating the menu
  if (calc) {
    return `${calc.matched.join("\n• ")}\n\nTotal: Rs. ${calc.total.toLocaleString("en-US")}\nContact: 0760032632`;
  }
  return `${PACKAGE_REPLIES[lang]}\n\n${HARDWARE_REPLIES[lang]}`;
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

        // New user: only start POS flow on POS-related or greeting messages
        if (!session) {
          if (!isPosRelated(text) && !["hi", "hello", "hey"].includes(text.toLowerCase())) {
            continue;
          }
          session = { lang: null, step: "choose_lang" };
          userSessions.set(jid, session);
          const promptText = LANGUAGE_PROMPT.trim();
          await sock.sendMessage(jid, { text: promptText });
          await logInquiryToSupabase(jid, text, promptText, null);
          continue;
        }

        // Step 1: Select language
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
          session.step = "main_menu";
          const menuText = MENUS[session.lang];
          await sock.sendMessage(jid, { text: menuText });
          await logInquiryToSupabase(jid, text, menuText, session.lang);
          continue;
        }

        const lower = text.toLowerCase();

        // Reset language or show menu
        if (text === "0" || lower === "lang" || lower === "language") {
          session.lang = null;
          session.step = "choose_lang";
          await sock.sendMessage(jid, { text: LANGUAGE_PROMPT.trim() });
          continue;
        }

        if (lower === "menu") {
          session.step = "main_menu";
          await sock.sendMessage(jid, { text: MENUS[session.lang] });
          continue;
        }

        // Option 1: Packages
        if (text === "1") {
          session.step = "packages";
          const reply = PACKAGE_REPLIES[session.lang];
          await sock.sendMessage(jid, { text: reply });
          await logInquiryToSupabase(jid, text, reply, session.lang);
          continue;
        }

        // Option 2: Hardware
        if (text === "2") {
          session.step = "hardware";
          const reply = HARDWARE_REPLIES[session.lang];
          await sock.sendMessage(jid, { text: reply });
          await logInquiryToSupabase(jid, text, reply, session.lang);
          continue;
        }

        // Option 3: Combo / Custom Price Calculation
        if (text === "3") {
          session.step = "awaiting_combo";
          const reply = COMBO_PROMPTS[session.lang];
          await sock.sendMessage(jid, { text: reply });
          await logInquiryToSupabase(jid, text, reply, session.lang);
          continue;
        }

        // Option 4: Representative / Call
        if (text === "4") {
          session.step = "handoff";
          const reply = HANDOFF_REPLIES[session.lang];
          await sock.sendMessage(jid, { text: reply });
          await logInquiryToSupabase(jid, text, reply, session.lang);
          continue;
        }

        // If user was asked for combo items (step === "awaiting_combo"), calculate/answer directly
        if (session.step === "awaiting_combo") {
          session.step = "main_menu";
          const reply = await generatePosReply(session.lang, text);
          await sock.sendMessage(jid, { text: reply });
          await logInquiryToSupabase(jid, text, reply, session.lang);
          continue;
        }

        // Ignore unrelated personal/family chats
        if (!isPosRelated(text)) {
          continue;
        }

        // AI + exact pricing calculation for any other POS question
        const reply = await generatePosReply(session.lang, text);
        await sock.sendMessage(jid, { text: reply });
        await logInquiryToSupabase(jid, text, reply, session.lang);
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
