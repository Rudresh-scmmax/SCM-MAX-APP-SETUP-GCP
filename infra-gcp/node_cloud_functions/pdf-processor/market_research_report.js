import { LLMInterface } from "llm-interface";

function initLLM() {
  if (process.env.GEMINI_API_KEY === undefined) {
    throw new Error("GEMINI_API_KEY environment variable is not set");
  }

  LLMInterface.setApiKey({ gemini: process.env.GEMINI_API_KEY });
}

export async function generateTakeaways(extractedText) {
  initLLM();

  console.log("Extracted text for takeaways:", extractedText);

  const system_msg = `
    You are a helpful assistant that extracts key takeaways from market research reports.
    Your task is to:
    1. Identify and extract the **publication** (the publisher, e.g., ICIS, Chem Analyst, S&P Global, etc.) of the report. If not found, use "Unknown".
    2. Identify and extract the **published date** of the report.
    3. Determine which **material** (e.g., acetic acid, carbon, glycerin, butadiene, etc.) the report is about.
    4. Summarize the key takeaways in 2-5 bullet points using '-' as a separator.
    5. Return the output in *pure JSON format only*. Do not include any explanation or markdown.
    6. Ensure the entire JSON output is **no longer than 1000 characters total**.

    Example format:
    {
      "publication": "ICIS",
      "published_date": "YYYY-MM-DD",
      "material": "Material Name",
      "takeaways": [
        "- Bullet point 1",
        "- Bullet point 2"
      ]
    }
    If any field is missing in the text, use your best guess or "Unknown".
  `;

  const payload = {
    model: "gemini-2.0-flash",
    messages: [
      { type: "system", content: system_msg },
      { type: "user", content: extractedText },
    ],
    max_tokens: 2000,
  };

  const response = await LLMInterface.sendMessage("gemini", payload);

  let takeaways = response.results;

  takeaways = takeaways.replace(/```json|```/g, "").trim();

  // Fallback: add publication if missing
  try {
    const parsed = JSON.parse(takeaways);
    if (!parsed.publication) parsed.publication = "Unknown";
    takeaways = JSON.stringify(parsed);
  } catch (e) {
    // ignore, return as is
  }

  console.log("Cleaned takeaways string:", takeaways);

  return takeaways;
}

export async function extractNewsFromText(extractedText, newslink = null) {
  initLLM();

  const system_msg = `
You are a helpful assistant that extracts structured news from market/industry news articles.
Your task is to:

1. Identify and extract all news items from the input text. For each item, extract:
  - "published_date" (YYYY-MM-DD or "Unknown") [MANDATORY]
  - "material" (e.g., acetic acid, carbon, etc. or "Unknown") [MANDATORY]
  - "title" (max 120 characters or "Unknown") [MANDATORY]
  - "region" The geographic region that the report is centered on (e.g., US, India, Europe, China). If not specified, use "Unknown".
  - "newslink" (use provided newslink if available, otherwise null)

2. Return the output as a pure JSON array of objects.
3. Do NOT include trailing commas or markdown.
4. Do NOT explain anything — only return raw JSON.
5. Ensure the array is closed properly and total output is under 1000 characters.
`;

  const payload = {
    model: "gemini-2.0-flash",
    messages: [
      { type: "system", content: system_msg },
      { type: "user", content: extractedText },
    ],
    max_tokens: 2048,
  };

  const response = await LLMInterface.sendMessage("gemini", payload);

  let newsArr = response.results;

  // STEP 1: Remove markdown and trailing commas
  newsArr = newsArr
    .replace(/```json|```/g, "")
    .replace(/,\s*([\]}])/g, "$1")
    .trim();

  // STEP 2: Attempt to fix unclosed JSON arrays
  if (!newsArr.endsWith("]")) {
    const lastObjectClose = newsArr.lastIndexOf("}");
    if (lastObjectClose !== -1) {
      newsArr = newsArr.slice(0, lastObjectClose + 1) + "\n]";
      if (!newsArr.startsWith("[")) {
        newsArr = "[" + newsArr;
      }
    }
  }

  try {
    let parsed = JSON.parse(newsArr);
    if (!Array.isArray(parsed)) parsed = [parsed];

    parsed = parsed.map(item => ({
      published_date: item.published_date || "Unknown",
      material: item.material || "Unknown",
      title: item.title || "Unknown",
      region: item.region || "Unknown",
      newslink: item.newslink !== undefined ? item.newslink : newslink,
    }));

    newsArr = JSON.stringify(parsed);
  } catch (e) {
    console.error("❌ Failed to parse newsData:", e.message);
    newsArr = "[]";
  }

  console.log("✅ Cleaned news array string:", newsArr);

  return newsArr;
}

