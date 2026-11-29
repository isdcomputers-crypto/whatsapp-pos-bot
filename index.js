import makeWASocket, { useMultiFileAuthState, DisconnectReason } from '@whiskeysockets/baileys';
import { GoogleGenAI } from '@google/genai';
import { createClient } from '@supabase/supabase-js';
import qrcode from 'qrcode-terminal';
import pino from 'pino';
import http from 'http';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || '';
const PORT = process.env.PORT || 3000;

if (!GEMINI_API_KEY) {
  console.error('Missing GEMINI_API_KEY environment variable');
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
const supabase =
  SUPABASE_URL && SUPABASE_ANON_KEY ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('WhatsApp POS Bot is running');
}).listen(PORT, () => {
  console.log(`Health server listening on port ${PORT}`);
});

const DEFAULT_PRICES = [
  { name: 'Lifetime POS System (Local Storage only, no database)', price: 15000 },
  { name: 'POS System with Database', price: 30000 },
  {
    name: 'Full Hardware Set (CPU, Monitor, Keyboard, Mouse, Barcode Scanner, 80mm Printer)',
    price: 70000
  },
  { name: 'Barcode Scanner (USB, Used / Handuse)', price: 9000 },
  { name: 'POS Printer (80mm)', price: 15000 }
];

const MODE_PROMPT_TEXT = `ආයුබෝවන්! මේ සම්බන්ධ වෙලා ඉන්නේ POS System & Hardware Bot එකයි.
ඔබට කෙසේ ඉදිරියට යන්න අවශ්‍යද?

1 - Bot සමඟ chat එකෙන් ඉදිරියට යන්න
2 - Call එකකින් විස්තර අසන්න (නැතහොත් නියෝජිතයෙක් සම්බන්ධ වේවි)

කරුණාකර 1 හෝ 2 ලෙස පිළිතුරු එවන්න.`;

const LANGUAGE_PROMPT_TEXT = `කරුණාකර ඔබේ භාෂාව තෝරන්න / Please select your preferred language / உங்கள் மொழியைத் தேர்ந்தெடுக்கவும்:

1 - සිංහල (Sinhala)
2 - English
3 - தமிழ் (Tamil)

1, 2, හෝ 3 ලෙස පිළිතුරු එවන්න.`;

const userSessionMap = new Map();

const POS_KEYWORDS = [
  'pos',
  'system',
  'software',
  'database',
  'db',
  'local',
  'lifetime',
  'price',
  'prices',
  'kiyada',
  'gana',
  'cost',
  'total',
  'package',
  'packages',
  'set',
  'hardware',
  'scanner',
  'barcode',
  'printer',
  '80mm',
  'thermal',
  'cpu',
  'monitor',
  'keyboard',
  'mouse',
  'handuse',
  'used',
  'demo',
  'buy',
  'ganna',
  'wistara',
  'edit',
  'modify',
  'update',
  'wenas',
  'විස්තර',
  'පොස්',
  'කීයද',
  'ගාණ',
  'ප්‍රින්ටර්',
  'ස්කෑනර්',
  'එකතුව',
  'වෙනස්',
  'விலை',
  'கணினி',
  'பிரிண்டர்',
  'ஸ்கேனர்'
];

function getCallModeReply(language) {
  if (language === 'English') {
    return 'Please give a call to connect for details, or a representative will connect with you.';
  }
  if (language === 'Tamil') {
    return 'விவரங்களுக்கு அழைத்து (call) தொடர்பு கொள்ளவும், அல்லது ஒரு பிரதிநிதி உங்களைத் தொடர்பு கொள்வார்.';
  }
  return 'කරුණාකර call එකක් අරන් සම්බන්ධ වන්න, නැතහොත් නියෝජිතයෙක් සම්බන්ධ වේවි.';
}

function getUnableToAnswerReply(language) {
  if (language === 'English') {
    return 'I cannot give a complete answer to this right now. Please give a call to connect, or a representative will connect with you.';
  }
  if (language === 'Tamil') {
    return 'இதற்கு இப்போது சரியான பதில் அளிக்க முடியவில்லை. தயவுசெய்து அழைத்து (call) தொடர்பு கொள்ளவும், அல்லது ஒரு பிரதிநிதி உங்களைத் தொடர்பு கொள்வார்.';
  }
  return 'මෙම ගැටලුවට මට දැන් සම්පූර්ණ පිළිතුරක් ලබා දීමට අපහසුයි. කරුණාකර call එකක් අරන් සම්බන්ධ වන්න, නැතහොත් නියෝජිතයෙක් සම්බන්ධ වේවි.';
}

function getTopicMenuText(language) {
  if (language === 'English') {
    return [
      'Please choose what you need help with:',
      '1 - Get a new POS system',
      '2 - Edit or customize an existing POS system',
      '3 - Get POS hardware items',
      '4 - Other details',
      '',
      'Reply with 1, 2, 3, or 4 (or type "menu" anytime).'
    ].join('\n');
  }

  if (language === 'Tamil') {
    return [
      'உங்களுக்கு எது தொடர்பான உதவி தேவை என்பதைத் தேர்ந்தெடுக்கவும்:',
      '1 - புதிய POS கணினி (System) பெற',
      '2 - ஏற்கனவே உள்ள POS கணினியை மாற்ற / திருத்த',
      '3 - POS Hardware பொருட்கள் பெற',
      '4 - மற்ற விவரங்கள்',
      '',
      '1, 2, 3, அல்லது 4 என பதிலளிக்கவும் (எப்போது வேண்டுமானாலும் "menu" என டைப் செய்யவும்).'
    ].join('\n');
  }

  return [
    'ඔබට අවශ්‍ය දේ තෝරන්න:',
    '1 - POS system එකක් අලුතින් ලබා ගන්න',
    '2 - POS එක edit කරන්න හෝ වෙනසක් කරන්න',
    '3 - System එකට ඕනි hardware item ලබාගන්න',
    '4 - වෙනත් විස්තර',
    '',
    '1, 2, 3, හෝ 4 ලෙස පිළිතුරු එවන්න (ඕනෑම වෙලාවක "menu" ලෙස ටයිප් කරන්න).'
  ].join('\n');
}

function getTopicPromptNote(topicChoice, language) {
  if (topicChoice === '1') {
    return `Customer selected Option 1 (Get a new POS system). Present POS software options (Lifetime POS System without database: Rs. 15,000; POS System with Database: Rs. 30,000) and if they mention hardware items, calculate exact item prices and final total clearly in ${language}.`;
  }
  if (topicChoice === '2') {
    return `Customer selected Option 2 (Edit or customize an existing POS system). Ask for: 1) Shop එක මොකක්ද?, 2) Shop එක කොහේද?, 3) මොකක්ද edit කරගන්න හෝ වෙනසක් කරගන්න ඕනි?, and 4) තවත් විස්තර — clearly explained in ${language}.`;
  }
  if (topicChoice === '3') {
    return `Customer selected Option 3 (Get POS hardware items). Mention hardware items & prices (Full Hardware Set: Rs. 70,000; Barcode Scanner USB Used/Handuse: Rs. 9,000; POS Printer 80mm: Rs. 15,000) and advise connecting via WhatsApp call for hardware details/orders in ${language}.`;
  }
  return `Customer selected Option 4 (Other details). Answer general POS/hardware/buying/demo questions helpfully in ${language}, or if unable to answer, advise calling or that a representative will connect.`;
}

function getTopicFallbackReply(topicChoice, language, prices) {
  const lines = prices.map(
    (p, idx) => `${idx + 1}. ${p.name}: රු. ${Number(p.price).toLocaleString('en-US')}`
  );

  if (topicChoice === '1') {
    if (language === 'English') {
      return [
        'New POS System Options:',
        '• Lifetime POS System (Local Storage only, no database): Rs. 15,000',
        '• POS System with Database: Rs. 30,000',
        'Tell me which system and any hardware items you want so I can calculate the total.'
      ].join('\n');
    }
    if (language === 'Tamil') {
      return [
        'புதிய POS System விருப்பங்கள்:',
        '• Lifetime POS System (Local Storage மட்டும்): Rs. 15,000',
        '• POS System with Database: Rs. 30,000',
        'உங்களுக்கு தேவையானவற்றை கூறினால் மொத்த தொகை கணக்கிடப்படும்.'
      ].join('\n');
    }
    return [
      'අලුත් POS System විකල්ප:',
      '• Lifetime POS System (Local Storage පමණයි, database නැත): රු. 15,000',
      '• POS System with Database: රු. 30,000',
      'ඔබට අවශ්‍ය system එක සහ hardware items කියන්න — මුළු එකතුව (total) හදලා කියන්නම්.'
    ].join('\n');
  }

  if (topicChoice === '2') {
    if (language === 'English') {
      return [
        'To edit or customize your POS system, please share:',
        '1. What is the shop?',
        '2. Where is the shop located?',
        '3. What do you want to edit or change?',
        '4. Any other details?'
      ].join('\n');
    }
    if (language === 'Tamil') {
      return [
        'உங்கள் POS கணினியை மாற்ற அல்லது திருத்த கீழே உள்ள விவரங்களைக் கூறவும்:',
        '1. கடை என்ன?',
        '2. கடை எங்கே உள்ளது?',
        '3. எதை மாற்ற / திருத்த வேண்டும்?',
        '4. வேறு விவரங்கள் ஏதேனும் உள்ளதா?'
      ].join('\n');
    }
    return [
      'POS system එක edit කරන්න හෝ වෙනසක් කරගන්න අවශ්‍ය නම්, පහත විස්තර ලබා දෙන්න:',
      '1. Shop එක මොකක්ද?',
      '2. Shop එක කොහේද?',
      '3. මොකක්ද edit කරගන්න හෝ වෙනසක් කරගන්න ඕනි?',
      '4. තවත් විස්තර'
    ].join('\n');
  }

  if (topicChoice === '3') {
    if (language === 'English') {
      return [
        'Please connect via a WhatsApp call regarding hardware items and details.',
        '• Full Hardware Set (CPU, Monitor, Keyboard, Mouse, Barcode Scanner, 80mm Printer): Rs. 70,000',
        '• Barcode Scanner (USB, Used / Handuse): Rs. 9,000',
        '• POS Printer (80mm): Rs. 15,000'
      ].join('\n');
    }
    if (language === 'Tamil') {
      return [
        'Hardware பொருட்கள் மற்றும் விவரங்களுக்கு WhatsApp call மூலம் தொடர்பு கொள்ளவும்.',
        '• Full Hardware Set: Rs. 70,000',
        '• Barcode Scanner (USB, Handuse): Rs. 9,000',
        '• POS Printer (80mm): Rs. 15,000'
      ].join('\n');
    }
    return [
      'Hardware item පිළිබඳ විස්තර සහ මිල ගණන් සඳහා කරුණාකර WhatsApp call එකකින් සම්බන්ධ වන්න.',
      '• Full Hardware Set (CPU, Monitor, Keyboard, Mouse, Barcode Scanner, 80mm Printer): රු. 70,000',
      '• Barcode Scanner (USB, Handuse): රු. 9,000',
      '• POS Printer (80mm): රු. 15,000'
    ].join('\n');
  }

  if (topicChoice === '4') {
    return getUnableToAnswerReply(language);
  }

  return ['මිල ලැයිස්තුව:', ...lines, getUnableToAnswerReply(language)].join('\n');
}

function looksLikePosInquiry(text) {
  const lower = text.toLowerCase();
  return POS_KEYWORDS.some((kw) => lower.includes(kw));
}

function detectModeChoice(text) {
  const clean = text.trim().toLowerCase();
  if (clean === '1' || clean.includes('bot') || clean.includes('chat')) return 'bot';
  if (
    clean === '2' ||
    clean.includes('call') ||
    clean.includes('කෝල්') ||
    clean.includes('නියෝජිත')
  ) {
    return 'call';
  }
  return null;
}

function detectLanguageChoice(text) {
  const clean = text.trim().toLowerCase();
  if (clean === '1' || clean.includes('sinhala') || clean.includes('සිංහල')) {
    return 'Sinhala';
  }
  if (clean === '2' || clean.includes('english')) {
    return 'English';
  }
  if (clean === '3' || clean.includes('tamil') || clean.includes('தமிழ்')) {
    return 'Tamil';
  }
  return null;
}

function detectTopicChoice(text) {
  const clean = text.trim().toLowerCase();
  if (clean === '1' || clean.includes('aluth') || clean.includes('අලුත්') || clean.includes('new')) {
    return '1';
  }
  if (
    clean === '2' ||
    clean.includes('edit') ||
    clean.includes('wenas') ||
    clean.includes('වෙනස්') ||
    clean.includes('modify')
  ) {
    return '2';
  }
  if (
    clean === '3' ||
    clean.includes('hardware') ||
    clean.includes('printer') ||
    clean.includes('scanner') ||
    clean.includes('ප්‍රින්ටර්') ||
    clean.includes('ස්කෑනර්')
  ) {
    return '3';
  }
  if (clean === '4' || clean.includes('wena') || clean.includes('වෙනත්') || clean.includes('other')) {
    return '4';
  }
  return null;
}

async function getPrices() {
  if (!supabase) return DEFAULT_PRICES;
  try {
    const { data, error } = await supabase
      .from('pos_prices')
      .select('item_name, price_lkr, is_active')
      .eq('is_active', true);

    if (error || !data || data.length === 0) {
      return DEFAULT_PRICES;
    }
    return data.map((row) => ({
      name: row.item_name,
      price: Number(row.price_lkr)
    }));
  } catch {
    return DEFAULT_PRICES;
  }
}

async function getUserSession(jid) {
  if (userSessionMap.has(jid)) {
    return userSessionMap.get(jid);
  }
  const session = { mode: null, language: null, topic: null };
  if (!supabase) {
    userSessionMap.set(jid, session);
    return session;
  }
  try {
    const { data } = await supabase
      .from('bot_languages')
      .select('language')
      .eq('sender_jid', jid)
      .maybeSingle();

    if (data?.language) {
      session.language = data.language;
      session.mode = 'bot';
    }
  } catch {
    // Ignore if table not created yet
  }
  userSessionMap.set(jid, session);
  return session;
}

async function saveUserSession(jid, session) {
  userSessionMap.set(jid, session);
  if (!supabase || !session.language) return;
  try {
    await supabase
      .from('bot_languages')
      .upsert({ sender_jid: jid, language: session.language, updated_at: new Date().toISOString() });
  } catch {
    // Ignore if table not created yet
  }
}

async function logInquiry(senderJid, incomingText, replyText, replySource) {
  if (!supabase) return;
  try {
    await supabase.from('pos_inquiries').insert({
      sender_jid: senderJid,
      incoming_text: incomingText,
      reply_text: replyText,
      reply_source: replySource
    });
  } catch {
    // Ignore logging errors
  }
}

function buildSystemPrompt(language, topicChoice, prices) {
  const priceLines = prices
    .map((p, idx) => `${idx + 1}. ${p.name}: Rs. ${Number(p.price).toLocaleString('en-US')}`)
    .join('\n');

  return `
You are a helpful sales assistant for a POS System & POS Hardware business in Sri Lanka.
You MUST reply strictly in ${language}. When language is Sinhala, write clearly in Sinhala script (සිංහල අකුරු) while keeping standard terms like POS, Lifetime POS, Database, Hardware, Barcode Scanner, 80mm Printer, and Rs. clear. Keep replies clear, polite, and concise.
${getTopicPromptNote(topicChoice, language)}

STRICT FILTER RULE:
- Only reply if the message is asking about a POS system, POS software, local storage vs database POS, POS packages, POS pricing/total cost, editing/customizing a POS system, barcode scanner, 80mm POS printer, hardware set, or demo/buying/other details.
- If you cannot give a clear/complete answer to a question, state clearly that the customer should call to connect or that a representative will connect with them (in ${language}).
- If the message is completely outside business inquiries and not a menu/topic reply, output EXACTLY: IGNORE

EXACT PRICE LIST (LKR / Rs.):
${priceLines}

CALCULATION RULES:
- When a customer asks for multiple items or combinations separately, add the exact item prices carefully and show the clear breakdown plus the final total in Rs.
- Do not invent discounts or extra charges unless explicitly asked. If something is unclear, ask a brief clarifying question.
`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout(promise, ms, label = 'Request') {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    )
  ]);
}

async function getPosReply(userText, language, topicChoice) {
  const prices = await getPrices();
  const fallbackText = getTopicFallbackReply(topicChoice, language, prices);

  const isTopicSelection = ['1', '2', '3', '4'].includes(userText.trim());
  if (!isTopicSelection && !looksLikePosInquiry(userText)) {
    return { reply: getUnableToAnswerReply(language), source: 'unable_fallback' };
  }

  const maxAttempts = 2;
  const systemInstruction = buildSystemPrompt(language, topicChoice, prices);

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      console.log(`Calling Gemini in ${language} (attempt ${attempt}/${maxAttempts})...`);
      const response = await withTimeout(
        ai.models.generateContent({
          model: 'gemini-3.8-flash',
          contents: userText,
          config: {
            systemInstruction,
            temperature: 0.2
          }
        }),
        15000,
        'Gemini generateContent'
      );

      const text = (response.text || '').trim();
      console.log('Gemini response text:', text);

      if (!text || text === 'IGNORE') {
        return { reply: getUnableToAnswerReply(language), source: 'unable_fallback' };
      }
      return { reply: text, source: 'gemini' };
    } catch (err) {
      const msg = String(err?.message || err || '');
      console.warn(`Gemini attempt ${attempt}/${maxAttempts} failed:`, msg);

      if (attempt === maxAttempts) {
        console.log('Gemini unavailable or quota reached — sending topic fallback.');
        return { reply: fallbackText, source: 'fallback' };
      }

      await sleep(1200);
    }
  }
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

let isStarting = false;

async function startBot() {
  if (isStarting) return;
  isStarting = true;

  try {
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
        isStarting = false;
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
        console.log('Connection closed. Reconnecting:', shouldReconnect);
        if (shouldReconnect) {
          setTimeout(() => startBot(), 2000);
        }
      } else if (connection === 'open') {
        isStarting = false;
        console.log('WhatsApp POS Bot connected successfully!');
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify' && type !== 'append') return;

      for (const msg of messages) {
        if (!msg.message || msg.key.fromMe) continue;

        const jid = msg.key.remoteJid;
        if (
          !jid ||
          jid.endsWith('@g.us') ||
          jid.endsWith('@newsletter') ||
          jid === 'status@broadcast'
        ) {
          continue;
        }

        const incomingText = extractMessageText(msg);
        if (!incomingText) continue;

        console.log('Incoming message from', jid, ':', incomingText);

        try {
          const lower = incomingText.toLowerCase().trim();
          const session = await getUserSession(jid);

          if (lower === 'language' || lower === 'lang') {
            session.mode = 'bot';
            session.language = null;
            session.topic = null;
            await saveUserSession(jid, session);

            await sock.sendPresenceUpdate('composing', jid);
            await sleep(800);
            await sock.sendMessage(jid, { text: LANGUAGE_PROMPT_TEXT });
            await sock.sendPresenceUpdate('paused', jid);
            continue;
          }

          if (lower === 'menu' || lower === 'start' || lower === 'help') {
            session.mode = null;
            session.language = null;
            session.topic = null;
            await saveUserSession(jid, session);

            await sock.sendPresenceUpdate('composing', jid);
            await sleep(800);
            await sock.sendMessage(jid, { text: MODE_PROMPT_TEXT });
            await sock.sendPresenceUpdate('paused', jid);
            continue;
          }

          if (!session.mode) {
            const chosenMode = detectModeChoice(incomingText);
            if (chosenMode === 'call') {
              session.mode = 'call';
              await saveUserSession(jid, session);

              await sock.sendPresenceUpdate('composing', jid);
              await sleep(800);
              await sock.sendMessage(jid, { text: getCallModeReply('Sinhala') });
              await sock.sendPresenceUpdate('paused', jid);
              continue;
            }
            if (chosenMode === 'bot') {
              session.mode = 'bot';
              await saveUserSession(jid, session);

              await sock.sendPresenceUpdate('composing', jid);
              await sleep(800);
              await sock.sendMessage(jid, { text: LANGUAGE_PROMPT_TEXT });
              await sock.sendPresenceUpdate('paused', jid);
              continue;
            }

            await sock.sendPresenceUpdate('composing', jid);
            await sleep(800);
            await sock.sendMessage(jid, { text: MODE_PROMPT_TEXT });
            await sock.sendPresenceUpdate('paused', jid);
            continue;
          }

          if (session.mode === 'call') {
            const chosenMode = detectModeChoice(incomingText);
            if (chosenMode === 'bot') {
              session.mode = 'bot';
              session.language = null;
              session.topic = null;
              await saveUserSession(jid, session);

              await sock.sendPresenceUpdate('composing', jid);
              await sleep(800);
              await sock.sendMessage(jid, { text: LANGUAGE_PROMPT_TEXT });
              await sock.sendPresenceUpdate('paused', jid);
              continue;
            }

            await sock.sendPresenceUpdate('composing', jid);
            await sleep(800);
            await sock.sendMessage(jid, {
              text: getCallModeReply(session.language || 'Sinhala')
            });
            await sock.sendPresenceUpdate('paused', jid);
            continue;
          }

          if (!session.language) {
            const chosenLang = detectLanguageChoice(incomingText);
            if (chosenLang) {
              session.language = chosenLang;
              session.topic = null;
              await saveUserSession(jid, session);

              await sock.sendPresenceUpdate('composing', jid);
              await sleep(800);
              await sock.sendMessage(jid, { text: getTopicMenuText(chosenLang) });
              await sock.sendPresenceUpdate('paused', jid);
              continue;
            }

            await sock.sendPresenceUpdate('composing', jid);
            await sleep(800);
            await sock.sendMessage(jid, { text: LANGUAGE_PROMPT_TEXT });
            await sock.sendPresenceUpdate('paused', jid);
            continue;
          }

          if (!session.topic) {
            const chosenTopic = detectTopicChoice(incomingText);
            if (chosenTopic) {
              session.topic = chosenTopic;
              await saveUserSession(jid, session);
            } else {
              await sock.sendPresenceUpdate('composing', jid);
              await sleep(800);
              await sock.sendMessage(jid, { text: getTopicMenuText(session.language) });
              await sock.sendPresenceUpdate('paused', jid);
              continue;
            }
          } else {
            const maybeNewTopic = detectTopicChoice(incomingText);
            if (maybeNewTopic && ['1', '2', '3', '4'].includes(incomingText.trim())) {
              session.topic = maybeNewTopic;
              await saveUserSession(jid, session);
            }
          }

          const { reply, source } = await getPosReply(
            incomingText,
            session.language,
            session.topic || '4'
          );
          await logInquiry(jid, incomingText, reply, source);

          if (!reply) {
            console.log('No reply sent (empty).');
            continue;
          }

          await sock.sendPresenceUpdate('composing', jid);
          await sleep(1000);
          await sock.sendMessage(jid, { text: reply });
          await sock.sendPresenceUpdate('paused', jid);
          console.log('Sent reply to', jid);
        } catch (err) {
          console.error('Error handling message:', err?.message || err);
        }
      }
    });
  } catch (err) {
    isStarting = false;
    console.error('Failed to start bot:', err);
  }
}

startBot();
