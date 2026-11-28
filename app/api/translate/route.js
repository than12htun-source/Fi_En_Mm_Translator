export const runtime = "nodejs";
export const maxDuration = 30;

// Split long text into chunks of at most ~1500 characters on sentence boundaries
function chunkText(text, max = 1500) {
  const parts = text.match(/[^.!?\n]+[.!?]*\s*/g) || [text];
  const out = [];
  let cur = "";
  for (const p of parts) {
    if ((cur + p).length > max && cur) {
      out.push(cur);
      cur = p;
    } else cur += p;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

async function googleTranslate(text, from, to) {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t" +
    `&sl=${from}&tl=${to}&q=${encodeURIComponent(text)}`;
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error("google " + r.status);
  const j = await r.json();
  return (j[0] || []).map((s) => s[0]).join("");
}

async function myMemory(text, from, to) {
  const url =
    "https://api.mymemory.translated.net/get?q=" +
    encodeURIComponent(text.slice(0, 480)) +
    `&langpair=${from}|${to}`;
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error("mymemory " + r.status);
  const j = await r.json();
  if (j.responseStatus && Number(j.responseStatus) !== 200)
    throw new Error(j.responseDetails || "mymemory error");
  return j.responseData.translatedText;
}

async function translate(text, from, to) {
  const out = [];
  for (const c of chunkText(text)) {
    try {
      out.push(await googleTranslate(c, from, to));
    } catch {
      out.push(await myMemory(c, from, to));
    }
  }
  return out.join(" ").trim();
}

// Common Finnish noun case endings. These are presented as clues because
// endings can be ambiguous without a full morphological analyzer.
const CASE_ENDINGS = [
  [/^(?:mihin)$/i, "mihin", "the question word ‘to where?’ (illative)"],
  [/^(?:miss\u00e4)$/i, "miss\u00e4", "the question word ‘where?’ (inessive)"],
  [/^(?:mist\u00e4)$/i, "mist\u00e4", "the question word ‘from where?’ (elative)"],
  [/(?:ihin|isiin)$/i, "-ihin / -isiin", "plural illative case (to or into)"],
  [/(?:issa|iss\u00e4)$/i, "-issa / -iss\u00e4", "plural inessive case (in)"],
  [/(?:ista|ist\u00e4)$/i, "-ista / -ist\u00e4", "plural elative case (from inside)"],
  [/(?:illa|ill\u00e4)$/i, "-illa / -ill\u00e4", "plural adessive case (on or at)"],
  [/(?:ilta|ilt\u00e4)$/i, "-ilta / -ilt\u00e4", "plural ablative case (from a surface or place)"],
  [/(?:ille)$/i, "-ille", "plural allative case (to or onto)"],
  [/(?:ssa|ss\u00e4)$/i, "-ssa / -ss\u00e4", "inessive case (in or inside)"],
  [/(?:sta|st\u00e4)$/i, "-sta / -st\u00e4", "elative case (from inside or out of)"],
  [/(?:lla|ll\u00e4)$/i, "-lla / -ll\u00e4", "adessive case (on, at, or by)"],
  [/(?:lta|lt\u00e4)$/i, "-lta / -lt\u00e4", "ablative case (from a surface or place)"],
  [/(?:lle)$/i, "-lle", "allative case (to or onto)"],
  [/(?:ksi)$/i, "-ksi", "translative case (into or as)"],
  [/(?:na|n\u00e4)$/i, "-na / -n\u00e4", "essive case (as or in the role of)"],
  [/(?:seen|h(?:on|\u00f6n|\u00e4n|en|in|yn|un))$/i, "-seen / -hVn", "singular illative case (to or into; the ending varies by word)"],
  [/(?:an|\u00e4n|en|een|in|iin|on|oon|un|uun|yn|yyn)$/i, "vowel + -n", "singular illative case (to or into; the ending varies by word)"],
  [/(?:n)$/i, "-n", "genitive or accusative case (often possession or a total object)"],
  [/(?:ta|t\u00e4)$/i, "-ta / -t\u00e4", "possible partitive case (often a partial, ongoing, or unbounded object)"],
];

function explainGrammar(text) {
  const sentences = text.match(/[^.!?]+(?:[.!?]+|$)/g) || [text];
  return sentences.map((sentence, index) => {
    const words = sentence.match(/[\p{L}\p{M}]+/gu) || [];
    const clues = [];
    for (const word of words) {
      const match = CASE_ENDINGS.find(([pattern]) => pattern.test(word));
      if (match) clues.push(`"${word}" may use ${match[1]}, the ${match[2]}`);
    }
    if (clues.length < 4 && words.length) {
      const knownCaseWords = words.filter((word) => CASE_ENDINGS.some(([pattern]) => pattern.test(word)));
      const plainWord = words.find((word) => word.length > 1 && !knownCaseWords.includes(word));
      if (plainWord) clues.push(`"${plainWord}" may be nominative (the dictionary or basic form).`);
    }
    const uniqueClues = [...new Set(clues)].slice(0, 4);
    const detail = uniqueClues.length ? uniqueClues.join("; ") : "No common case ending was clear from the word endings.";
    return { index: index + 1, sentence: sentence.trim(), detail };
  });
}

export async function POST(req) {
  try {
    const { text, direction = "fi-en" } = await req.json();
    if (!text || !text.trim()) {
      return Response.json({ error: "Empty text" }, { status: 400 });
    }
    if (text.length > 5000) {
      return Response.json({ error: "Text too long (max 5000 characters)" }, { status: 400 });
    }
    if (direction === "en-fi") {
      const fi = await translate(text.trim(), "en", "fi");
      return Response.json({ fi });
    }
    const en = await translate(text.trim(), "fi", "en");
    // Pivot through English for better Myanmar quality
    const my = await translate(en, "en", "my");
    const grammarItems = explainGrammar(text.trim());
    const grammarEn = (await Promise.all(grammarItems.map(async ({ index, sentence, detail }) => {
      const sentenceEn = await translate(sentence, "fi", "en");
      return `Sentence ${index}: ${sentence}\nMeaning: ${sentenceEn}\nGrammar focus: ${detail}. S = singular; L = plural. Partitive -a/-\u00e4 can look like a nominative word. These are clues, not a full parse.`;
    }))).join("\n\n");
    const grammarMy = (await Promise.all(grammarEn.split(/\n\n/).map((entry) => translate(entry, "en", "my")))).join("\n\n");
    return Response.json({ en, my, grammarEn, grammarMy });
  } catch (e) {
    return Response.json({ error: e.message || "Translation failed" }, { status: 500 });
  }
}
