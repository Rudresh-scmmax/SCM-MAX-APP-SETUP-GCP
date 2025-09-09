// pdf-processor.js
import AWS from "aws-sdk";
import { extractTextFromImage } from "./api_interface.js";

import {
  generateTakeaways,
  extractNewsFromText,
} from "./market_research_report.js";
import { LLMInterface } from "llm-interface";
import pg from "pg";
import { promisify } from "util";
import { exec } from "child_process";
import fs from "fs";
import path from "path";

// Convert exec to promise-based
const execPromise = promisify(exec);

// Configure AWS
const s3 = new AWS.S3();

// Configure PostgreSQL
// const pool = new pg.Pool({
//   host: process.env.DB_HOST,
//   port: process.env.DB_PORT || 5432,
//   database: process.env.DB_NAME,
//   user: process.env.DB_USER,
//   password: process.env.DB_PASSWORD,
//   ssl: { rejectUnauthorized: false },
//   max: 10,
// });

if (!global.pgPool) {
  global.pgPool = new pg.Pool({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT || 5432,
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    ssl: { rejectUnauthorized: false },
    max: 3, // Keep small!
  });
}
const pool = global.pgPool;


const TMP_DIR = "/tmp";

// Function to initialize LLM
function initLLM() {
  if (process.env.GEMINI_API_KEY === undefined) {
    throw new Error("GEMINI_API_KEY environment variable is not set");
  }
  LLMInterface.setApiKey({ gemini: process.env.GEMINI_API_KEY });
}

// Function to analyze news content for tags
async function analyzeNewsForTags(title, material) {
  try {
    initLLM();

    const system_msg = `
You are a market intelligence expert. Analyze this news item and classify it into the appropriate categories.

News Title: ${title}
News Description: ${material}

Classify this news into these categories (can be multiple or none):
1. "Plant Closure" - Plant shutdowns, breakdowns, repairs, maintenance, outages, production halts, facility closures
2. "Force Majeure" - Natural disasters, earthquakes, floods, storms, port strikes, acts of god, uncontrollable events
3. "Taxes" - Taxes, tariffs, duties, import taxes, export taxes, customs duties, tax changes
4. "Rule Changes" - Regulatory changes, new regulations, policy changes, compliance requirements, legal changes

Return ONLY a JSON array of matching categories. If no categories match, return an empty array [].
Examples:
- "Plant shutdown due to earthquake" → ["Force Majeure", "Plant Closure"]
- "New tariffs imposed" → ["Taxes"]
- "Market prices stable" → []

Respond with only the JSON array, no explanations.
`;

    const payload = {
      model: "gemini-2.0-flash",
      messages: [
        { type: "system", content: system_msg },
        { type: "user", content: `Title: ${title}\nNews Description: ${material}` },
      ],
      max_tokens: 500,
    };

    const response = await LLMInterface.sendMessage("gemini", payload);
    let tags = response.results;
    tags = tags.replace(/```json|```/g, "").trim();
    try {
      return JSON.parse(tags);
    } catch (e) {
      console.error("Failed to parse tags:", tags);
      return [];
    }
  } catch (error) {
    console.error("Error analyzing news for tags:", error);
    return [];
  }
}

export const handler = async (event) => {
  let rowId;
  try {
    const bucket = event.Records[0].s3.bucket.name;
    const key = decodeURIComponent(
      event.Records[0].s3.object.key.replace(/\+/g, " ")
    );
    const fileName = path.basename(key);
    const fileNameWithoutExt = fileName.replace(".pdf", "");

    // Get the PDF file from S3
    const pdfData = await s3
      .getObject({
        Bucket: bucket,
        Key: key,
      })
      .promise();

    // Get metadata
    const metadata = pdfData.Metadata || {};
    rowId = parseInt(metadata["rowid"] || "0");

    const report_link = key;

    // Save PDF to temporary location
    const pdfPath = path.join(TMP_DIR, fileName);
    fs.writeFileSync(pdfPath, pdfData.Body);

    // Use Ghostscript to convert PDF to high-quality images
    const outputImagePattern = path.join(
      TMP_DIR,
      `${fileNameWithoutExt}-page-%03d.png`
    );
    await execPromise(
      `gs -dSAFER -dBATCH -dNOPAUSE -sDEVICE=png16m -r300 -dTextAlphaBits=4 -dGraphicsAlphaBits=4 -o ${outputImagePattern} ${pdfPath}`
    );

    // Get list of generated images
    const files = fs
      .readdirSync(TMP_DIR)
      .filter(
        (file) =>
          file.startsWith(`${fileNameWithoutExt}-page-`) &&
          file.endsWith(".png")
      );

    let allExtractedText = "";

    const MAX_PROCESSING_TIME = 12 * 60 * 1000; // 12 minutes in milliseconds
    const startTime = Date.now(); // Capture start time

    for (let i = 0; i < files.length; i++) {
      if (Date.now() - startTime > MAX_PROCESSING_TIME) {
        console.warn(
          "Image processing exceeded 12 minutes. Moving to the next step."
        );
        break; // Stop processing further images
      }

      const pageImagePath = path.join(TMP_DIR, files[i]);
      const pageNumber = i + 1;

      // Get image dimensions with ImageMagick
      const { stdout: dimensions } = await execPromise(
        `identify -format "%wx%h" ${pageImagePath}`
      );
      const [width, height] = dimensions.trim().split("x").map(Number);

      // Split the image into top and bottom halves
      const topHalfPath = path.join(
        TMP_DIR,
        `${fileNameWithoutExt}-page-${pageNumber}-top.png`
      );
      const bottomHalfPath = path.join(
        TMP_DIR,
        `${fileNameWithoutExt}-page-${pageNumber}-bottom.png`
      );

      const middleY = Math.floor(height / 2);

      // Crop and resize top half
      await execPromise(
        `convert ${pageImagePath} -crop ${width}x${middleY}+0+0 -resize 1000x -quality 90 ${topHalfPath}`
      );

      // Crop and resize bottom half
      await execPromise(
        `convert ${pageImagePath} -crop ${width}x${middleY}+0+${middleY} -resize 1000x -quality 90 ${bottomHalfPath}`
      );

      // Upload images to S3
      const topKey = `page-images/${fileNameWithoutExt}_page_${pageNumber}_top.png`;
      const bottomKey = `page-images/${fileNameWithoutExt}_page_${pageNumber}_bottom.png`;

      await s3
        .upload({
          Bucket: process.env.S3_BUCKET || bucket,
          Key: topKey,
          Body: fs.readFileSync(topHalfPath),
          ContentType: "image/png",
        })
        .promise();
      await s3
        .upload({
          Bucket: process.env.S3_BUCKET || bucket,
          Key: bottomKey,
          Body: fs.readFileSync(bottomHalfPath),
          ContentType: "image/png",
        })
        .promise();

      // Extract text from both halves
      const topText = await extractTextFromImage(fs.readFileSync(topHalfPath));
      const bottomText = await extractTextFromImage(
        fs.readFileSync(bottomHalfPath)
      );

      allExtractedText += topText + " " + bottomText + " ";

      // Cleanup
      fs.unlinkSync(topHalfPath);
      fs.unlinkSync(bottomHalfPath);
      fs.unlinkSync(pageImagePath);
    }

    // Clean up the original PDF
    fs.unlinkSync(pdfPath);

    console.log("key:", key);

    if (key.startsWith("news/")) {
      console.log("🔥 DEBUG: News processing with AI tagging enabled!");
      const newsDataRaw = await extractNewsFromText(
        allExtractedText,
        report_link
      );
      let newsArr;
      try {
        newsArr = JSON.parse(newsDataRaw);
      } catch {
        console.error("Failed to parse newsData:", newsDataRaw);
        return {
          statusCode: 400,
          body: JSON.stringify({ message: "Invalid news data" }),
        };
      }

      // Add AI tagging to each news item
      console.log("🔥 DEBUG: Starting AI tagging for", newsArr.length, "news items");
      const taggedNewsArr = [];
      for (const newsItem of newsArr) {
        console.log("🔥 DEBUG: Analyzing tags for:", newsItem.title);
        const tags = await analyzeNewsForTags(newsItem.title, newsItem.material);
        console.log("🔥 DEBUG: Got tags:", tags);
        taggedNewsArr.push({
          ...newsItem,
          tags: tags
        });
      }

      await upsertNewsHighlights(taggedNewsArr);
      return {
        statusCode: 200,
        body: JSON.stringify({ message: "News processed with tags" }),
      };
    }

    // --------- End news branch ---------

    // Default: process as pdfs/
    let takeaways = await generateTakeaways(allExtractedText);
    const lambdaEvent = {
      extractedText: allExtractedText,
      report_url: report_link,
    };
    callInsightLambda(lambdaEvent);

    try {
      const parsedTakeaways = JSON.parse(takeaways);
      const {
        published_date,
        material,
        takeaways: takeawayList,
        publication,
      } = parsedTakeaways;
      const formattedTakeaways = takeawayList.join("\n");

      const client = await pool.connect();
      let materialCode = "";
      const result = await client.query(
        "SELECT material_code FROM master_materials WHERE material_description = $1",
        [material]
      );
      materialCode = result.rows[0]?.material_code || "";

      if (!materialCode) {
        console.error("No material code found in status table");
        throw new Error("Material code is required");
      }
      try {
        await client.query(
          "INSERT INTO takeaways (date, publication, report_link, published_date, material_code, takeaway) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
          [
            new Date(),
            publication,
            report_link,
            published_date,
            materialCode,
            formattedTakeaways,
          ]
        );

        await client.query("UPDATE status SET status = $1 WHERE id = $2", [
          "completed",
          rowId,
        ]);
      } finally {
        client.release();
      }
    } catch (error) {
      console.error("Error processing JSON:", error);

      // Update status as failed
      const client = await pool.connect();
      try {
        await client.query("UPDATE status SET status = $1 WHERE id = $2", [
          "failed",
          rowId,
        ]);
      } finally {
        client.release();
      }

      // Return early or throw to trigger outer catch
      return {
        statusCode: 400,
        body: JSON.stringify({
          message: "Invalid JSON returned from generateTakeaways",
          error: error.message,
        }),
      };
    }
  } catch (error) {
    console.error("Error processing PDF:", error);

    const client = await pool.connect();
    try {
      await client.query("UPDATE status SET status = $1 WHERE id = $2", [
        "failed",
        rowId,
      ]);
    } finally {
      client.release();
    }

    return {
      statusCode: 500,
      body: JSON.stringify({
        message: "Error processing PDF",
        error: error.message,
        stack: error.stack,
      }),
    };
  }
};


export async function callInsightLambda(payloadData) {
  try {
    const response = await invokeLambda({
      functionName: process.env.NEWS_ARN,
      payload: JSON.stringify(payloadData),
    });

    const payload = await response.json();

    if (!response.ok) {
      throw new Error(
        `Lambda Function URL call failed: ${payload?.errorMessage || response.statusText
        }`
      );
    }

    return payload;
  } catch (error) {
    console.error("Error calling news-insight-agent via Function URL:", error);
    throw error;
  }
}

export async function upsertNewsHighlights(newsArr) {
  const client = await pool.connect();
  try {
    for (const news of newsArr) {
      // 1. Get material_code
      const matRes = await client.query(
        "SELECT material_code FROM master_materials WHERE material_description = $1 OR material_code = $2",
        [news.material, news.material]
      );
      const material_code = matRes.rows[0]?.material_code;
      if (!material_code) {
        console.warn(`No material_code found for material: ${news.material}`);
        continue;
      }

      // 2. Validate date
      if (!news.published_date || news.published_date === "Unknown") {
        console.warn(`No valid published_date for news: ${news.title}`);
        continue;
      }
      const date = new Date(news.published_date);
      const date_month = `${date.getFullYear()}-${String(
        date.getMonth() + 1
      ).padStart(2, "0")}-01`;

      const region = news.region || "Global";

      // 3. Find row by material_code + region + date_month
      const mphRes = await client.query(
        `SELECT id, news_highlight
         FROM material_price_history
         WHERE material_code = $1 AND region = $2 AND date_month = $3
         LIMIT 1`,
        [material_code, region, date_month]
      );

      let highlights = [];
      let mphRow = null;

      if (mphRes.rows.length) {
        mphRow = mphRes.rows[0];
        highlights = mphRow.news_highlight || [];
        if (typeof highlights === "string") {
          try {
            highlights = JSON.parse(highlights);
          } catch {
            highlights = [];
          }
        }
      }

      // 4. Prevent duplicates
      if (highlights.some((h) => h.title === news.title)) {
        console.log(`Title already exists in news_highlight: ${news.title}`);
        continue;
      }

      // 5. Add new highlight
      highlights.push({
        title: news.title,
        source: "News",
        news_url: news.newslink,
        published_date: news.published_date,
        tags: news.tags || [],
      });

      if (mphRow) {
        // ------------------------------------
        // Update existing row
        // ------------------------------------
        await client.query(
          "UPDATE material_price_history SET news_highlight = $1 WHERE id = $2",
          [JSON.stringify(highlights), mphRow.id]
        );
        console.log(
          `Updated news highlight for material_code ${material_code}, region ${region}, date_month ${date_month}`
        );
      } else {
        // ------------------------------------
        // Insert new row
        // ------------------------------------
        await client.query(
          `INSERT INTO material_price_history (
            material_code, region, date, date_month,
            news_highlight, source
          )
          VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            material_code,
            region,
            date.toISOString().split("T")[0],
            date_month,
            JSON.stringify(highlights),
            "News",
          ]
        );
        console.log(
          `Inserted new material_price_history for material_code ${material_code}, region ${region}, date_month ${date_month}`
        );
      }
    }
  } finally {
    client.release();
  }
}

