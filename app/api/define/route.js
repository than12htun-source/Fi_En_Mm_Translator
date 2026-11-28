export const runtime = "nodejs";
export const maxDuration = 30;

async function gtx(text, from, to, extra = "") {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t" +
    extra +
    `&sl=${from}&tl=${to}&q=${encodeURIComponent(text)}`;
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error("translate " + r.status);
  return r.json();
}

async function tr(text, from, to) {
  try {
    const j = await gtx(text, from, to);
    return (j[0] || []).map((s) => s[0]).join("").trim();
  } catch {
    return "";
  }
}

function clean(html) {
  return String(html || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

async function wiktionary(word) {
  try {
    const r = await fetch(
      "https://en.wiktionary.org/api/rest_v1/page/definition/" + encodeURIComponent(word),
      { headers: { "User-Agent": "fi-translator-app/1.0 (learning tool)" }, cache: "no-store" }
    );
    if (!r.ok) return [];
    const j = await r.json();
    const entries = j.fi || [];
    return entries.slice(0, 4).map((e) => ({
      pos: e.partOfSpeech,
      definitions: (e.definitions || [])
        .map((d) => ({
          text: clean(d.definition),
          example: d.examples && d.examples[0] ? clean(d.examples[0]) : "",
        }))
        .filter((d) => d.text)
        .slice(0, 3),
    }));
  } catch {
    return [];
  }
}

function analyzeWordForm(word) {
  const forms = [
    [/^(mihin)$/i, "mihin", "illative question word: to where?"],
    [/^(miss\u00e4)$/i, "miss\u00e4", "inessive question word: where?"],
    [/^(mist\u00e4)$/i, "mist\u00e4", "elative question word: from where?"],
    [/(?:ihin|isiin)$/i, "-ihin / -isiin", "plural illative: to or into"],
    [/(?:issa|iss\u00e4)$/i, "-issa / -iss\u00e4", "plural inessive: in"],
    [/(?:ista|ist\u00e4)$/i, "-ista / -ist\u00e4", "plural elative: from inside"],
    [/(?:illa|ill\u00e4)$/i, "-illa / -ill\u00e4", "plural adessive: on or at"],
    [/(?:ilta|ilt\u00e4)$/i, "-ilta / -ilt\u00e4", "plural ablative: from a surface or place"],
    [/(?:ille)$/i, "-ille", "plural allative: to or onto"],
    [/(?:ssa|ss\u00e4)$/i, "-ssa / -ss\u00e4", "inessive: in or inside"],
    [/(?:sta|st\u00e4)$/i, "-sta / -st\u00e4", "elative: from inside"],
    [/(?:lla|ll\u00e4)$/i, "-lla / -ll\u00e4", "adessive: on, at, or by"],
    [/(?:lta|lt\u00e4)$/i, "-lta / -lt\u00e4", "ablative: from a surface or place"],
    [/(?:lle)$/i, "-lle", "allative: to or onto"],
    [/(?:ksi)$/i, "-ksi", "translative: into or as"],
    [/(?:na|n\u00e4)$/i, "-na / -n\u00e4", "essive: as or in the role of"],
    [/(?:seen|h(?:on|\u00f6n|\u00e4n|en|in|yn|un))$/i, "-seen / -hVn", "singular illative: to or into"],
    [/(?:an|\u00e4n|en|een|in|iin|on|oon|un|uun|yn|yyn)$/i, "vowel + -n", "possible singular illative: to or into"],
    [/(?:n)$/i, "-n", "genitive or accusative: often possession or a total object"],
    [/(?:ta|t\u00e4)$/i, "-ta / -t\u00e4", "possible partitive: often partial or ongoing"],
  ];
  const match = forms.find(([pattern]) => pattern.test(word));
  return match
    ? [{ ending: match[1], explanation: match[2] }]
    : [{ ending: "No common case ending detected", explanation: "This may be a nominative or dictionary form; confirm with the sentence context." }];
}

export async function GET(req) {
  try {
    const word = (new URL(req.url).searchParams.get("word") || "").trim();
    if (!word || word.length > 60 || /\s{2,}/.test(word)) {
      return Response.json({ error: "Invalid word" }, { status: 400 });
    }

    const [main, defs] = await Promise.all([
      gtx(word, "fi", "en", "&dt=bd").catch(() => null),
      wiktionary(word),
    ]);

    const en = main ? (main[0] || []).map((s) => s[0]).join("").trim() : "";
    const alt = [];
    if (main && Array.isArray(main[1])) {
      for (const g of main[1]) {
        alt.push({ pos: g[0], words: (g[1] || []).slice(0, 5) });
      }
    }

    // Myanmar: main word + first few alternatives + first definition of each part of speech
    const myMain = en ? await tr(en, "en", "my") : "";
    const altWords = [...new Set(alt.flatMap((a) => a.words))].slice(0, 6);
    const altMy = await Promise.all(altWords.map((w) => tr(w, "en", "my")));
    const myMap = {};
    altWords.forEach((w, i) => (myMap[w] = altMy[i]));

    const defsMy = await Promise.all(
      defs.map((d) => (d.definitions[0] ? tr(d.definitions[0].text, "en", "my") : ""))
    );
    const meanings = defs.map((d, i) => ({ ...d, firstMy: defsMy[i] }));

    if (!en && !meanings.length) {
      return Response.json({ error: "Word not found" }, { status: 404 });
    }

    return Response.json({
      word,
      formClues: analyzeWordForm(word),
      en,
      my: myMain,
      alternatives: alt.map((a) => ({
        pos: a.pos,
        words: a.words.map((w) => ({ en: w, my: myMap[w] || "" })),
      })),
      meanings,
    });
  } catch (e) {
    return Response.json({ error: e.message || "Lookup failed" }, { status: 500 });
  }
}
