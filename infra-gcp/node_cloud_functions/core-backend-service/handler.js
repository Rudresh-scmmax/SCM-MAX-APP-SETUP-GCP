import express from "express";
import cors from "cors";
import serverless from "serverless-http"; // this is specific to AWS will need to change for GCP
import pg from "pg";
import multer from "multer";
import fs from "fs";
import { format, parseISO, startOfMonth } from "date-fns";
import { parse } from "csv-parse";
import xlsx from "xlsx";
import { Readable } from "stream";
import crypto from "crypto";

//import AWS from 'aws-sdk';
import { v4 as uuidv4 } from "uuid";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { authMiddleware } from "./index.js";
import { generateSignedUrl, invokeLambda } from "./s3_interface.js";
// import { upsertNewsHighlights } from "./pdf-processor.js";

import mime from "mime-types";

const s3 = new S3Client({
  region: process.env.AWS_REGION || "us-east-1",
});

const upload = multer({ dest: "/tmp" });

const app = express();

// Middleware
app.use(cors());
app.use(express.json());

const PREFIX_PATH = process.env.PREFIX_PATH || "/api/v1/core";

// PostgreSQL connection pool
const adminPool = new pg.Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT || 5432,
  database: "postgres", // Connect to default database first
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  ssl: { rejectUnauthorized: false },
});

// Pool for the application database
// const appPool = new pg.Pool({
//   host: process.env.DB_HOST,
//   port: process.env.DB_PORT || 5432,
//   database: process.env.DB_NAME,
//   user: process.env.DB_USER,
//   password: process.env.DB_PASSWORD,
//   ssl: { rejectUnauthorized: false },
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
const appPool = global.pgPool;

app.post(`${PREFIX_PATH}/execute-dml`, authMiddleware(), async (req, res) => {
  const { query } = req.body;
  const client = await appPool.connect();
  try {
    const result = await client.query(query);
    res.json({
      message: "DML query executed successfully",
      result: result.rows,
    });
  } catch (err) {
    console.error("Error executing DML query:", err);
    res.status(500).json({ error: "Failed to execute DML query" });
  } finally {
    client.release();
  }
});

// Endpoint to create the table
app.post(
  `${PREFIX_PATH}/create-db-and-table`,
  authMiddleware(),
  async (req, res) => {
    try {
      // First create the database
      const adminClient = await adminPool.connect();
      try {
        // Check if database exists
        const dbExists = await adminClient.query(
          "SELECT 1 FROM pg_database WHERE datname = $1",
          [process.env.DB_NAME]
        );

        if (dbExists.rows.length === 0) {
          // Create the database if it doesn't exist
          await adminClient.query(`CREATE DATABASE ${process.env.DB_NAME}`);
          console.log(`Database ${process.env.DB_NAME} created`);
        }
      } finally {
        adminClient.release();
      }

      // Now create the table in the new database
      const appClient = await appPool.connect();
      try {
        await appClient.query(`
CREATE TABLE IF NOT EXISTS users (
	id SERIAL PRIMARY KEY,
	name VARCHAR(100),
	email VARCHAR(100) NOT NULL UNIQUE,
	password_hash VARCHAR(100) NOT NULL,
	created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS takeaways (
	id SERIAL PRIMARY KEY,
	date DATE NOT NULL,
	publication VARCHAR(100) NOT NULL,
	report_link VARCHAR(100) NOT NULL,
	published_date DATE,
	material VARCHAR(100),
	takeaway TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS status (
	id SERIAL PRIMARY KEY,
	name VARCHAR(100) NOT NULL,
	pdfKey VARCHAR(100),
	status VARCHAR(100) NOT NULL,
	timestamp TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tiles (
	id SERIAL PRIMARY KEY,
	name VARCHAR(100) NOT NULL,
	active BOOLEAN NOT NULL DEFAULT TRUE
);

ALTER TABLE status 
ADD COLUMN user_id INT REFERENCES users(id);

CREATE TABLE material_price_history ( 
    id SERIAL PRIMARY KEY, 
    material_code VARCHAR(50) NOT NULL, 
    date VARCHAR(20) NOT NULL, 
    price_per_uom VARCHAR(50) NOT NULL, 
    currency VARCHAR(10) NOT NULL, 
    region VARCHAR(100) NOT NULL, 
    frequency VARCHAR(50), 
    capacity_utilization VARCHAR(50), 
    conversion_spread VARCHAR(50), 
    factors_influencing_demand VARCHAR(255), 
    demand_outlook VARCHAR(255), 
    factors_influencing_supply VARCHAR(255), 
    supply_disruption VARCHAR(255), 
    business_cycle VARCHAR(255), 
    news_highlight VARCHAR(255), 
    forecasted_value_short VARCHAR(50), 
    forecasted_date VARCHAR(20), 
    forecasted_value_long VARCHAR(50), 
    factors_influencing_forecast VARCHAR(255),
    CONSTRAINT fk_material FOREIGN KEY (material_code) REFERENCES master_materials(material_code) ON DELETE CASCADE
);

CREATE TABLE master_materials (
    material_code VARCHAR(50) PRIMARY KEY,
    material_description VARCHAR(255) NOT NULL,
    material_type VARCHAR(50) NOT NULL,
    material_category VARCHAR(100),
    base_uom VARCHAR(10) NOT NULL,
    currency VARCHAR(10),
    cas_no VARCHAR(50),
    unspsc_code VARCHAR(50),
    hsn_code VARCHAR(50)
);

CREATE TABLE update_activity_log (
    id SERIAL PRIMARY KEY,
    material_price_history_id INT NOT NULL,
    updated_by VARCHAR(100) NOT NULL,  -- Username or user ID who performed the update
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,  -- Timestamp of update
    column_name VARCHAR(100) NOT NULL,  -- Name of the column that was updated
    old_value TEXT,  -- Previous value of the column
    new_value TEXT,  -- Updated value of the column
    CONSTRAINT fk_material_history FOREIGN KEY (material_price_history_id) 
        REFERENCES material_price_history(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS quotations (
  id SERIAL PRIMARY KEY,
  vendor_name VARCHAR(255) NOT NULL,
  material_code VARCHAR(255) NOT NULL,
  price_per_unit DECIMAL(10,2) NOT NULL,
  currency VARCHAR(10) NOT NULL DEFAULT 'USD',
  country_of_origin VARCHAR(255),
  quote_date TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
);



-- Insert the tiles into the tiles table
INSERT INTO tiles (name, active) 
VALUES 
	('Market Research Report', TRUE), 
	('Customer Service Automation', FALSE), 
	('Business Intelligence', FALSE);
            `);
        console.log("Table created successfully");
      } finally {
        appClient.release();
      }

      res.json({ message: "Database and table created successfully" });
    } catch (err) {
      console.error("Error creating database and table:", err);
      res.status(500).json({ error: "Failed to create database and table" });
    }
  }
);

app.get(`${PREFIX_PATH}/tables`, authMiddleware(), async (req, res) => {
  try {
    const client = await appPool.connect();
    try {
      // Query to get all tables and their columns from the current database
      const query = `
                SELECT 
                    t.table_name,
                    array_agg(
                        json_build_object(
                            'column_name', c.column_name,
                            'data_type', c.data_type,
                            'is_nullable', c.is_nullable,
                            'column_default', c.column_default
                        )
                    ) as columns
                FROM 
                    information_schema.tables t
                    JOIN information_schema.columns c 
                        ON t.table_name = c.table_name
                WHERE 
                    t.table_schema = 'public'
                    AND t.table_type = 'BASE TABLE'
                GROUP BY 
                    t.table_name;
            `;

      const result = await client.query(query);

      if (result.rows.length === 0) {
        return res.json({ message: "No tables found", tables: [] });
      }

      res.json({
        message: "Tables retrieved successfully",
        tables: result.rows,
      });
    } finally {
      client.release();
    }
  } catch (err) {
    console.error("Error retrieving tables:", err);
    res.status(500).json({ error: "Failed to retrieve tables" });
  }
});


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

app.post(`${PREFIX_PATH}/query`, async (req, res) => {
  try {
    const { sql } = req.body;

    if (!sql) {
      return res.status(400).json({ error: "SQL query is required" });
    }

    const client = await appPool.connect();
    try {
      const result = await client.query(sql);

      res.json({
        message: "Query executed successfully",
        rows: result.rows,
      });
    } finally {
      client.release();
    }
  } catch (err) {
    console.error("Error executing query:", err);
    res.status(500).json({ error: "Failed to execute query", message: err });
  }
});

app.get(`${PREFIX_PATH}/takeaway`, authMiddleware(), async (req, res) => {
  try {
    const client = await appPool.connect();
    try {
      const { material_code } = req.query;

      let query = "SELECT * FROM takeaways";
      const queryParams = [];

      if (material_code && material_code !== "All") {
        query += " WHERE material_code = $1";
        queryParams.push(material_code);
      }

      query += " ORDER BY published_date DESC";

      const result = await client.query(query, queryParams);

      // Convert report_links to signed URLs using the helper
      const rowsWithSignedUrls = await Promise.all(
        result.rows.map(async (row) => {
          row.report_link = await generateSignedUrl(row.report_link);
          return row;
        })
      );

      res.json(rowsWithSignedUrls);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error("Error getting takeaways:", err);
    res.status(500).json({ error: "Failed to get takeaways" });
  }
});

app.get(`${PREFIX_PATH}/materials`, authMiddleware(), async (req, res) => {
  try {
    const client = await appPool.connect();
    try {
      const result = await client.query(`
                SELECT DISTINCT material_description, material_code  FROM master_materials ORDER BY material_description ASC
            `);

      //   const materials = result.rows.map((row) => {row.material_description});

      res.json(result.rows);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error("Error fetching materials:", err);
    res.status(500).json({ error: "Failed to fetch materials" });
  }
});

app.post(
  `${PREFIX_PATH}/upload-pdf`,
  authMiddleware(),
  upload.single("file"),
  async (req, res) => {
    const client = await appPool.connect();
    const file = req.file;
    const { materialCode } = req.body;
    const originalFileName = file?.originalname;
    let insertedId = null;
    const pdfKey = `pdfs/${uuidv4()}.pdf`;

    try {
      if (!file) {
        return res.status(400).json({ error: "No PDF uploaded" });
      }

      if (!materialCode) {
        return res.status(400).json({ error: "Material code is required" });
      }

      const { publication } = req.body;
      const userId = req.auth.userId;

      const fileContent = fs.readFileSync(file.path);
      const fileHash = crypto
        .createHash("sha256")
        .update(fileContent)
        .digest("hex");

      const existingFile = await client.query(
        "SELECT id FROM status WHERE file_hash = $1",
        [fileHash]
      );

      if (existingFile.rows.length > 0) {
        fs.unlinkSync(file.path);
        return res
          .status(400)
          .json({ error: "An identical PDF file already exists" });
      }

      const result = await client.query(
        "INSERT INTO status (name, pdfKey, status, user_id, file_hash, material_code) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
        [originalFileName, pdfKey, "processing", userId, fileHash, materialCode]
      );

      insertedId = result.rows[0].id;

      // Upload to S3
      const command = new PutObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: pdfKey,
        Body: fileContent,
        ContentType: "application/pdf",
        Metadata: {
          rowid: insertedId.toString(),
        },
      });

      await s3.send(command);

      fs.unlinkSync(file.path);

      res.json({
        message: "PDF uploaded successfully",
        pdfKey,
        id: insertedId,
        status: "processing",
      });
    } catch (err) {
      console.error("Error uploading PDF:", err);

      if (insertedId) {
        await client.query("UPDATE status SET status = $1 WHERE id = $2", [
          "failed",
          insertedId,
        ]);
      }

      res
        .status(500)
        .json({ error: "Failed to upload PDF", details: err.message });
    } finally {
      client.release();
    }
  }
);

app.get(`${PREFIX_PATH}/pdf-status`, authMiddleware(), async (req, res) => {
  try {
    const client = await appPool.connect();
    const result = await client.query("SELECT * FROM status");
    client.release();

    res.json(result.rows);
  } catch (err) {
    console.error("Error getting PDF status:", err);
    return res.status(500).json({ error: "Failed to get PDF status" });
  }
});

app.get(`${PREFIX_PATH}/pdf-status/:id`, authMiddleware(), async (req, res) => {
  const client = await appPool.connect();

  try {
    const { id } = req.params;
    const result = await client.query("SELECT * FROM status WHERE id = $1", [
      id,
    ]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "PDF status not found" });
    }

    res.json(result.rows[0]); // Return the first (and only) item directly
  } catch (err) {
    console.error("Error checking PDF status:", err);
    return res.status(500).json({ error: "Failed to check PDF status" });
  } finally {
    client.release();
  }
});

app.post(`${PREFIX_PATH}/toggle-tile`, authMiddleware(), async (req, res) => {
  const { tile, active } = req.body;

  const client = await appPool.connect();
  try {
    // Check if the tile exists
    const result = await client.query("SELECT * FROM tiles WHERE name = $1", [
      tile,
    ]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Module not found" });
    }

    // Update the active status to the value from the request
    await client.query("UPDATE tiles SET active = $1 WHERE name = $2", [
      active,
      tile,
    ]);

    res.json({ message: "Module updated successfully" });
  } catch (err) {
    console.error("Error toggling tile:", err);
    return res.status(500).json({ error: "Failed to toggle tile" });
  } finally {
    client.release();
  }
});

app.get(
  `${PREFIX_PATH}/material-price-history`,
  authMiddleware(),
  async (req, res) => {
    const { material_code, region, limit } = req.query;

    if (!material_code || !region) {
      return res.status(400).json({
        error: "'material_code' and 'region' are required query parameters.",
      });
    }

    const client = await appPool.connect();
    try {
      let query = `
        SELECT *, TO_CHAR(TO_DATE(date, 'YYYY-MM-DD'), 'Mon YYYY') AS month
        FROM material_price_history
        WHERE material_code = $1 AND region = $2
          AND TO_DATE(date, 'YYYY-MM-DD') < CURRENT_DATE
          AND price_per_uom IS NOT NULL
        ORDER BY TO_DATE(date, 'YYYY-MM-DD') DESC
      `;

      if (limit && !isNaN(parseInt(limit))) {
        query += ` LIMIT ${parseInt(limit)}`;
      }

      const priceHistoryResult = await client.query(query, [
        material_code,
        region,
      ]);

      const rowsWithSignedUrls = await Promise.all(
        priceHistoryResult.rows.map(async (row) => {
          // --- news_highlight ---
          let newsHighlight = row.news_highlight;
          if (typeof newsHighlight === "string") {
            try {
              newsHighlight = JSON.parse(newsHighlight);
            } catch {
              newsHighlight = null;
            }
          }
          if (Array.isArray(newsHighlight)) {
            for (const item of newsHighlight) {
              if (item?.news_url) {
                item.news_url = await generateSignedUrl(item.news_url);
              }
            }
            row.news_highlight = newsHighlight;
          } else if (newsHighlight?.news_url) {
            newsHighlight.news_url = await generateSignedUrl(
              newsHighlight.news_url
            );
            row.news_highlight = newsHighlight;
          }

          // --- factors_influencing_supply ---
          let supplyFactors = row.factors_influencing_supply;
          if (typeof supplyFactors === "string") {
            try {
              supplyFactors = JSON.parse(supplyFactors);
            } catch {
              supplyFactors = null;
            }
          }
          if (Array.isArray(supplyFactors)) {
            for (const item of supplyFactors) {
              if (item?.news_url) {
                item.news_url = await generateSignedUrl(item.news_url);
              }
            }
            row.factors_influencing_supply = supplyFactors;
          }

          // --- factors_influencing_demand ---
          let demandFactors = row.factors_influencing_demand;
          if (typeof demandFactors === "string") {
            try {
              demandFactors = JSON.parse(demandFactors);
            } catch {
              demandFactors = null;
            }
          }
          if (Array.isArray(demandFactors)) {
            for (const item of demandFactors) {
              if (item?.news_url) {
                item.news_url = await generateSignedUrl(item.news_url);
              }
            }
            row.factors_influencing_demand = demandFactors;
          }

          return row;
        })
      );

      res.json(rowsWithSignedUrls);
    } catch (err) {
      console.error("Error fetching material price history:", err);
      return res.status(500).json({ error: "Failed to fetch data" });
    } finally {
      client.release();
    }
  }
);

app.get(
  `${PREFIX_PATH}/demand-supply-trend`,
  authMiddleware(),
  async (req, res) => {
    const { material_code, region } = req.query;

    if (!material_code || !region) {
      return res.status(400).json({
        error: "Both 'material' and 'region' are required query parameters.",
      });
    }

    const client = await appPool.connect();
    try {
      // const materialResult = await client.query(
      //   "SELECT material_code FROM master_materials WHERE material_description = $1",
      //   [normalizeMaterial(material)]
      // );

      // if (materialResult.rows.length === 0) {
      //   return res.status(404).json({ error: "Material not found" });
      // }

      // const material_code = materialResult.rows[0].material_code;

      const result = await client.query(
        `SELECT * FROM material_price_history
			 WHERE material_code = $1 AND region = $2
			 ORDER BY date DESC`,
        [material_code, region]
      );

      const flattened = [];

      for (const row of result.rows) {
        const demandFactors = parseFactors(row.factors_influencing_demand);
        const supplyFactors = parseFactors(row.factors_influencing_supply);
        const newsHighlightObj =
          typeof row.news_insights_obj === "string"
            ? JSON.parse(row.news_insights_obj)
            : row.news_insights_obj;

        if (demandFactors.length === 0 && supplyFactors.length === 0) continue;

        for (const d of demandFactors) {
          flattened.push({
            date: row.date,
            material_code: row.material_code,
            demand_factor:
              typeof d === "string"
                ? d
                : {
                  title: d.title,
                  news_url: await generateSignedUrl(d.news_url),
                },
            supply_factor: null,
            source: newsHighlightObj?.source || null,
          });
        }

        for (const s of supplyFactors) {
          flattened.push({
            date: row.date,
            material_code: row.material_code,
            demand_factor: null,
            supply_factor:
              typeof s === "string"
                ? s
                : {
                  title: s.title,
                  news_url: await generateSignedUrl(s.news_url),
                },
            source: newsHighlightObj?.source || null,
          });
        }
      }

      res.json(flattened);
    } catch (err) {
      console.error("Error in demand-supply-trend:", err);
      res.status(500).json({ error: "Failed to fetch data" });
    } finally {
      client.release();
    }
  }
);

app.get(`${PREFIX_PATH}/news-insights`, authMiddleware(), async (req, res) => {
  const { material_code, region } = req.query;

  if (!material_code || !region) {
    return res.status(400).json({
      error: "Both 'material' and 'region' are required query parameters.",
    });
  }

  const client = await appPool.connect();
  try {
    const result = await client.query(
      `SELECT date, news_highlight, news_insights_obj
			 FROM material_price_history
			 WHERE material_code = $1 AND region = $2
			 ORDER BY date DESC`,
      [material_code, region]
    );

    const flattened = [];

    for (const row of result.rows) {
      if (Array.isArray(row.news_highlight)) {
        const newsHighlightObj =
          typeof row.news_insights_obj === "string"
            ? JSON.parse(row.news_insights_obj)
            : row.news_insights_obj;
        for (const item of row.news_highlight) {
          flattened.push({
            date: item.published_date,
            title: item.title,
            news_url: await generateSignedUrl(item.news_url),
            source: newsHighlightObj?.source || item.source || null,
          });
        }
      }
    }

    flattened.sort((a, b) => new Date(b.date) - new Date(a.date));
    res.json(flattened);
  } catch (err) {
    console.error("Error in /news-insights:", err);
    res.status(500).json({ error: "Failed to fetch news insights" });
  } finally {
    client.release();
  }
});

function parseFactors(input) {
  if (!input) return [];
  if (Array.isArray(input)) return input;

  if (typeof input === "string") {
    try {
      const parsed = JSON.parse(input);
      return Array.isArray(parsed) ? parsed : [input];
    } catch {
      return [input];
    }
  }

  return [];
}

app.get(
  `${PREFIX_PATH}/supplier-tracking`,
  authMiddleware(),
  async (req, res) => {
    const { material_code, region } = req.query;

    if (!material_code || !region) {
      return res.status(400).json({
        error:
          "Both 'material_code' and 'region' are required query parameters.",
      });
    }

    const client = await appPool.connect();
    try {
      const dbResult = await client.query(
        `SELECT date, supplier, development, news_url
       FROM supplier_developments
       WHERE material_code = $1 AND region = $2
       ORDER BY date DESC`,
        [material_code, region]
      );

      const events = dbResult.rows.map((row) => ({
        date: row.date,
        supplier: row.supplier,
        development: row.development,
        news_url: row.news_url,
      }));

      res.json(events);
    } catch (err) {
      console.error("Error in /supplier-tracking:", err);
      res.status(500).json({ error: "Failed to fetch supplier developments" });
    } finally {
      client.release();
    }
  }
);

app.get(
  `${PREFIX_PATH}/supplier_regions`,
  authMiddleware(),
  async (req, res) => {
    const { material_code } = req.query;
    if (!material_code) {
      return res.status(400).json({ error: "'material_code' is required" });
    }
    try {
      const client = await appPool.connect();
      try {
        const query = `
        SELECT DISTINCT region  
        FROM supplier_developments 
        WHERE region IS NOT NULL AND material_code = $1
      `;
        const result = await client.query(query, [material_code]);
        const regions = result.rows.map((row) => row.region);
        res.json(regions);
      } finally {
        client.release();
      }
    } catch (err) {
      console.error("Error fetching regions:", err);
      res.status(500).json({ error: "Failed to fetch regions" });
    }
  }
);

app.get(
  `${PREFIX_PATH}/shutdown-tracking`,
  authMiddleware(),
  async (req, res) => {
    const { material_code, region } = req.query;

    if (!material_code || !region) {
      return res.status(400).json({
        error:
          "Both 'material_code' and 'region' are required query parameters.",
      });
    }

    const client = await appPool.connect();
    try {
      const dbResult = await client.query(
        `SELECT date, producer, key_takeaway, news_url, shutdown_from, shutdown_to, impact
       FROM shutdown_tracker
       WHERE material_code = $1 AND region = $2
       ORDER BY date ASC`,
        [material_code, region]
      );

      const events = dbResult.rows.map((row) => ({
        date: row.date,
        producer: row.producer,
        key_takeaway: row.key_takeaway,
        news_url: row.news_url,
        shutdown_from: row.shutdown_from,
        shutdown_to: row.shutdown_to,
        impact: row.impact,
      }));

      res.json(events);
    } catch (err) {
      console.error("Error in /supplier-tracking:", err);
      res.status(500).json({ error: "Failed to fetch supplier developments" });
    } finally {
      client.release();
    }
  }
);

app.get(
  `${PREFIX_PATH}/shutdown_regions`,
  authMiddleware(),
  async (req, res) => {
    const { material_code } = req.query;
    if (!material_code) {
      return res.status(400).json({ error: "'material_code' is required" });
    }
    try {
      const client = await appPool.connect();
      try {
        const query = `
        SELECT DISTINCT region  
        FROM shutdown_tracker 
        WHERE region IS NOT NULL AND material_code = $1
      `;
        const result = await client.query(query, [material_code]);
        const regions = result.rows.map((row) => row.region);
        res.json(regions);
      } finally {
        client.release();
      }
    } catch (err) {
      console.error("Error fetching regions:", err);
      res.status(500).json({ error: "Failed to fetch regions" });
    }
  }
);

app.post(
  `${PREFIX_PATH}/update-material-price-history`,
  authMiddleware(),
  async (req, res) => {
    const { id, field, value } = req.body;
    const updatedBy = req.auth.userId;

    if (!id || !field || value === undefined || !updatedBy) {
      return res.status(400).json({ error: "Missing required parameters" });
    }

    const client = await appPool.connect();
    try {
      const allowedFields = [
        "currency",
        "region",
        "frequency",
        "capacity_utilization",
        "conversion_spread",
        "factors_influencing_demand",
        "demand_outlook",
        "factors_influencing_supply",
        "supply_summary",
        "demand_summary",
        "supply_disruption",
        "business_cycle",
        "news_highlight",
        "forecasted_value_short",
        "forecasted_date",
        "forecasted_value_long",
        "factors_influencing_forecast",
      ];

      if (!allowedFields.includes(field)) {
        return res.status(400).json({ error: "Invalid field for update" });
      }

      // Fetch old value before updating
      const oldValueQuery = `SELECT ${field}, region, material_code FROM material_price_history WHERE id = $1`;
      const oldValueResult = await client.query(oldValueQuery, [id]);

      if (oldValueResult.rows.length === 0) {
        return res.status(404).json({ error: "Record not found" });
      }

      const oldValue = oldValueResult.rows[0][field];
      const region = oldValueResult.rows[0]["region"];
      const material_code = oldValueResult.rows[0]["material_code"];

      const materialResult = await client.query(
        "SELECT material_description FROM master_materials WHERE material_code = $1",
        [material_code]
      );

      if (materialResult.rows.length === 0) {
        return res.status(404).json({ error: "Material not found." });
      }

      const material = materialResult.rows[0].material_description;

      let formattedValue;

      if (
        ["factors_influencing_demand", "factors_influencing_supply"].includes(
          field
        )
      ) {
        try {
          const parsed = JSON.parse(value);
          formattedValue = parsed;
        } catch (e) {
          formattedValue = value;
          formattedValue = JSON.stringify(formattedValue);
        }
      } else {
        formattedValue = value;
      }

      const updateQuery = `UPDATE material_price_history SET ${field} = $1 WHERE id = $2`;
      await client.query(updateQuery, [formattedValue, id]);

      const logQuery = `
            INSERT INTO update_activity_log 
            (material_price_history_id, updated_by, column_name, old_value, new_value) 
            VALUES ($1, $2, $3, $4, $5)
        `;
      await client.query(logQuery, [
        id,
        updatedBy,
        field,
        oldValue,
        formattedValue,
      ]);

      // await triggerForecastAndInsert(material_code, region, client);
      // await getRecommendations(region, material_code, material, client);

      res.json({ message: "Material price history updated successfully" });
    } catch (err) {
      console.error("Error updating material price history:", err);
      res.status(500).json({
        error: "Failed to update material price history",
        message: err,
        value: value,
      });
    } finally {
      client.release();
    }
  }
);

app.post(
  `${PREFIX_PATH}/trigger-forecast`,
  authMiddleware(),
  async (req, res) => {
    const { material_code, region } = req.body;

    if (!material_code || !region) {
      return res
        .status(400)
        .json({ error: "material_code and region are required" });
    }

    const client = await appPool.connect();
    try {
      await triggerForecastAndInsert(material_code, region, client);
      res.json({
        message: "Forecast data triggered and inserted successfully.",
      });
    } catch (err) {
      console.error("Error in triggerForecastAndInsert API:", err);
      res
        .status(500)
        .json({ error: "Failed to trigger forecast", details: err.message });
    } finally {
      client.release();
    }
  }
);

const triggerForecastAndInsert = async (material_code, region, client) => {
  const historyQuery = `
	SELECT date, price_per_uom, capacity_utilization, demand_outlook, supply_disruption, business_cycle
	FROM material_price_history
	WHERE material_code = $1
		AND region = $2
		AND date::date < date_trunc('month', CURRENT_DATE)
	ORDER BY date::date DESC
	LIMIT 20
`;

  const historyResult = await client.query(historyQuery, [
    material_code,
    region,
  ]);

  console.log("historyResult: ", historyResult.rows);

  const normalizeCategory = (val) =>
    typeof val === "string"
      ? val
        .trim()
        .toLowerCase()
        .replace(/\b\w/g, (c) => c.toUpperCase())
      : val;

  const historicalData = historyResult.rows.map((row) => ({
    date: new Date(row.date).toISOString().split("T")[0],
    price_per_uom: row.price_per_uom,
    capacity_utilization: row.capacity_utilization,
    demand_outlook: normalizeCategory(row.demand_outlook),
    supply_disruption: row.supply_disruption,
    business_cycle: row.business_cycle,
  }));

  const payload = {
    action: "forecast",
    current_date: new Date().toISOString().split("T")[0],
    capacity: 83,
    utilization: 83,
    demand_outlook: "High",
    supply_disruption: "NO",
    business_cycle: "Stable",
    historical_data: historicalData,
  };

  console.log("payload", payload);

  const response = await invokeLambda({
    functionName: process.env.FORECASTING_ARN,
    payload: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(`Forecast API call failed with status ${response.status}`);
  }

  const forecastData = await response.json();

  for (const { date, forecast_price } of forecastData) {
    const dateMonth = format(startOfMonth(parseISO(date)), "yyyy-MM-dd");

    await client.query(
      `
			INSERT INTO material_price_history (
			  material_code, region, date, forecasted_average_value, date_month
			)
			VALUES ($1, $2, $3, $4, $5)
			ON CONFLICT (material_code, region, date_month)
			DO UPDATE SET forecasted_average_value = EXCLUDED.forecasted_average_value
		  `,
      [material_code, region, date, forecast_price, dateMonth]
    );
  }
};

app.post(
  `${PREFIX_PATH}/update-takeaway`,
  authMiddleware(),
  async (req, res) => {
    const { id, takeaway } = req.body;
    const updatedBy = req.auth.userId;

    if (!id || takeaway === undefined || !updatedBy) {
      return res.status(400).json({ error: "Missing required parameters" });
    }

    const client = await appPool.connect();
    try {
      // Get the old value
      const result = await client.query(
        "SELECT takeaway FROM takeaways WHERE id = $1",
        [id]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({ error: "Takeaway not found" });
      }

      const oldValue = result.rows[0].takeaway;

      // Update the value
      await client.query("UPDATE takeaways SET takeaway = $1 WHERE id = $2", [
        takeaway,
        id,
      ]);

      res.json({ message: "Takeaway updated successfully" });
    } catch (error) {
      console.error("Error updating takeaway:", error);
      res.status(500).json({ error: "Failed to update takeaway" });
    } finally {
      client.release();
    }
  }
);

app.get(
  `${PREFIX_PATH}/get-recommendation`,
  authMiddleware(),
  async (req, res) => {
    const { material_code, region } = req.query;

    if (!material_code || !region) {
      return res.status(400).json({
        error: "Both 'material' and 'region' are required query parameters.",
      });
    }

    const client = await appPool.connect();

    try {
      // const materialResult = await client.query(
      //   "SELECT material_code FROM master_materials WHERE material_description = $1",
      //   [normalizeMaterial(material)]
      // );

      // if (materialResult.rows.length === 0) {
      //   return res.status(404).json({ error: "Material not found." });
      // }

      // const material_code = materialResult.rows[0].material_code;

      const result = await client.query(
        `SELECT * FROM forecast_recommendation 
			 WHERE material_code = $1 AND region = $2`,
        [material_code, region]
      );

      const historyRes = await client.query(
        `SELECT date, price_per_uom::numeric, conversion_spread::numeric 
			 FROM material_price_history 
			 WHERE material_code = $1 AND region = $2 AND price_per_uom IS NOT NULL
			 ORDER BY date ASC`,
        [material_code, region]
      );

      const history = historyRes.rows;
      if (history.length === 0) {
        return res.status(404).json({
          error: "No pricing history available for this material and region.",
        });
      }

      const latest = history[history.length - 1];

      // Get previous month
      const now = new Date();
      const previousMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const previousMonthData = [...history].reverse().find((h) => {
        const d = new Date(h.date);
        return (
          d.getFullYear() === previousMonth.getFullYear() &&
          d.getMonth() === previousMonth.getMonth()
        );
      });

      const jan1 = new Date(now.getFullYear(), 0, 1);
      const ytdBase =
        history.find((h) => new Date(h.date) >= jan1) || history[0];

      // Volatility - Last 6 months
      const sixMonthsAgo = new Date();
      sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
      const last6Months = history.filter(
        (h) => new Date(h.date) >= sixMonthsAgo
      );

      // Key Metrics
      const currentPrice = parseFloat(latest.price_per_uom);
      const previousPrice = previousMonthData
        ? parseFloat(previousMonthData.price_per_uom)
        : null;

      const ytdChange = ytdBase
        ? (
          ((currentPrice - parseFloat(ytdBase.price_per_uom)) /
            parseFloat(ytdBase.price_per_uom)) *
          100
        ).toFixed(1)
        : null;

      const priceChange = previousPrice
        ? (((currentPrice - previousPrice) / previousPrice) * 100).toFixed(1)
        : null;

      let volatility = null;
      if (last6Months.length > 1) {
        const mean =
          last6Months.reduce((acc, p) => acc + parseFloat(p.price_per_uom), 0) /
          last6Months.length;
        const variance =
          last6Months.reduce((acc, p) => {
            const diff = parseFloat(p.price_per_uom) - mean;
            return acc + diff * diff;
          }, 0) / last6Months.length;
        volatility = Math.sqrt(variance).toFixed(2);
      }

      const conversionSpread =
        latest.conversion_spread != null
          ? Number(latest.conversion_spread)
          : null;
      const previousConversion =
        previousMonthData?.conversion_spread != null
          ? Number(previousMonthData.conversion_spread)
          : null;

      const conversionChange =
        conversionSpread != null &&
          previousConversion != null &&
          previousConversion !== 0
          ? (
            ((conversionSpread - previousConversion) / previousConversion) *
            100
          ).toFixed(1)
          : null;

      // Attach news
      const newsResult = await client.query(
        `SELECT (news_highlight->0->>'title') AS latest_news_title 
			 FROM material_price_history 
			 WHERE news_highlight IS NOT NULL AND region = $1 AND material_code = $2 
			 ORDER BY date DESC 
			 LIMIT 1`,
        [region, material_code]
      );

      const latestNewsTitle = newsResult.rows[0]?.latest_news_title || null;

      let finalRecommendation = null;

      if (result.rows.length > 0 && result.rows[0].recommendation) {
        finalRecommendation = result.rows[0].recommendation;
      } else {
        try {
          finalRecommendation = await getRecommendations(
            region,
            material_code,
            material,
            client
          );
        } catch (recErr) {
          console.warn("Recommendation generation failed:", recErr.message);
          finalRecommendation = null;
        }
      }

      const responsePayload = {
        recommendation: finalRecommendation || null,
        latest_news_title: latestNewsTitle,
        key_metrics: {
          current_price: currentPrice != null ? currentPrice.toFixed(2) : "",
          price_change_from_month: priceChange ?? "",
          ytd_change: ytdChange ?? "",
          volatility_6m: volatility ?? "",
          conversion_spread:
            conversionSpread != null ? conversionSpread.toFixed(2) : "",
          conversion_change_from_month: conversionChange ?? "",
        },
      };

      return res.json(responsePayload);
    } catch (error) {
      console.error("Error in /get-recommendation:", error);
      return res.status(500).json({ error: "Internal Server Error" });
    } finally {
      client.release();
    }
  }
);

function getRelativeDate(dateString) {
  const date = new Date(dateString);
  const now = new Date();

  const dateOnly = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  );
  const nowOnly = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const diffTime = nowOnly - dateOnly;
  const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays === 0) return "today";
  if (diffDays === 1) return "yesterday";
  if (diffDays < 0) return `${Math.abs(diffDays)} days Later`;
  return `${diffDays} days ago`;
}

const getRecommendations = async (region, material_code, material, client) => {
  const result = await client.query(
    `SELECT json_agg(forecasted_average_value ORDER BY date ASC) AS prices 
		 FROM (
			 SELECT forecasted_average_value, date 
			 FROM material_price_history 
			 WHERE material_code = $1 AND region = $2 
			 ORDER BY date DESC 
			 LIMIT 24
		 ) sub;`,
    [material_code, region]
  );

  let forecastPrices = result.rows[0]?.prices || [];

  // Sanitize prices
  forecastPrices = forecastPrices.filter(
    (p) => typeof p === "number" && !isNaN(p)
  );

  if (forecastPrices.length === 0) {
    console.warn(
      `[getRecommendations] No valid forecast prices found for material: ${material_code}, region: ${region}`
    );
    return null;
  }

  const payload = {
    action: "recommendation",
    material: material,
    forecast_price: forecastPrices,
  };

  console.log("[getRecommendations] Payload sent to Lambda:", payload);

  let recommendation = null;

  try {
    const response = await invokeLambda({
      functionName: process.env.FORECASTING_ARN,
      payload: JSON.stringify(payload),
    });

    if (!response.ok) {
      throw new Error(
        `Forecast API call failed with status ${response.status}`
      );
    }

    recommendation = await response.json();

    await client.query(
      `INSERT INTO forecast_recommendation (region, material_code, recommendation)
		 VALUES ($1, $2, $3)
		 ON CONFLICT (region, material_code)
		 DO UPDATE SET recommendation = EXCLUDED.recommendation`,
      [region, material_code, recommendation]
    );
  } catch (error) {
    console.error("[getRecommendations] Lambda call failed:", error.message);
    // Optional: insert a fallback empty recommendation or log only
  }

  return recommendation;
};

app.get(`${PREFIX_PATH}/dailyUpdates`, authMiddleware(), async (req, res) => {
  const client = await appPool.connect();

  try {
    const marketNewsResult = await client.query(
      `
      WITH expanded_news AS (
        SELECT
          material_code::TEXT,
          nh_item->>'title' AS title,
          (nh_item->>'published_date')::DATE AS published_date,
          date::TIMESTAMP,
          ROW_NUMBER() OVER (
            PARTITION BY material_code
            ORDER BY (nh_item->>'published_date')::DATE DESC
          ) AS rn
        FROM material_price_history,
        LATERAL jsonb_array_elements(news_highlight) AS nh_item
        WHERE material_code IN ('M0003', 'M0001') AND news_highlight IS NOT NULL
      )
      SELECT
        material_code,
        title AS summary,
        published_date AS date,
        'Market News' AS category
      FROM expanded_news
      WHERE rn = 1
      `
    );

    const supplierUpdatesResult = await client.query(
      `
      SELECT DISTINCT ON (material_code)
        material_code::TEXT,
        development::TEXT AS summary,
        date::TIMESTAMP AS date,
        'Supplier Update' AS category
      FROM supplier_developments
      WHERE material_code IN ('M0003', 'M0001')
      ORDER BY material_code, date DESC
      `
    );

    const combinedResults = [
      ...marketNewsResult.rows,
      ...supplierUpdatesResult.rows,
    ];

    const materialCodes = [
      ...new Set(combinedResults.map((row) => row.material_code)),
    ];

    const descResult = await client.query(
      `
      SELECT material_code, material_description
      FROM master_materials
      WHERE material_code = ANY($1)
      `,
      [materialCodes]
    );

    const descMap = new Map();
    descResult.rows.forEach(({ material_code, material_description }) => {
      descMap.set(material_code, material_description);
    });

    const resultArr = combinedResults.map(
      ({ material_code, summary, date, category }) => ({
        material_description: descMap.get(material_code) || material_code,
        summary,
        category,
        timeframe: getRelativeDate(date),
      })
    );

    res.json(resultArr);
  } catch (error) {
    console.error("Error fetching daily updates:", error);
    res.status(500).json({ error: "Internal Server Error" });
  } finally {
    client.release();
  }
});

app.get(
  `${PREFIX_PATH}/material-prices`,
  authMiddleware(),
  async (req, res) => {
    const client = await appPool.connect();
    const { material_code, region } = req.query;

    if (!material_code || !region) {
      return res.status(400).json({
        error: "Both 'material' and 'region' are required query parameters.",
      });
    }

    // const materialResult = await client.query(
    //   "SELECT material_code FROM master_materials WHERE material_description = $1",
    //   [normalizeMaterial(material)]
    // );

    // if (materialResult.rows.length === 0) {
    //   return res.status(404).json({ error: "Material not found" });
    // }

    // const material_code = materialResult.rows[0].material_code;

    try {
      const result = await client.query(
        `
			WITH UniqueMonths AS (
				SELECT DISTINCT TO_CHAR(TO_DATE(date, 'YYYY-MM-DD'), 'YYYY-MM') AS month_key
				FROM material_price_history
				ORDER BY month_key DESC
				LIMIT 40
			)
			SELECT 
				TO_CHAR(TO_DATE(date, 'YYYY-MM-DD'), 'Mon YYYY') AS month,
				price_per_uom AS price,
				news_highlight AS news,
				forecasted_value_short AS short_forecast,
				forecasted_value_long AS long_forecast,
				forecasted_average_value AS forecast_average
			FROM material_price_history
			WHERE TO_CHAR(TO_DATE(date, 'YYYY-MM-DD'), 'YYYY-MM') IN (SELECT month_key FROM UniqueMonths)
			AND material_code = $1
			AND region = $2
			ORDER BY TO_DATE(date, 'YYYY-MM-DD') ASC;
			`,
        [material_code, region]
      );

      res.json(result.rows);
    } catch (error) {
      console.log("Error fetching material prices:", error);
      res.status(500).json({ error: "Internal Server Error" });
    } finally {
      client.release();
    }
  }
);

app.get(`${PREFIX_PATH}/price_regions`, authMiddleware(), async (req, res) => {
  const { material_code, column_not_tobe_null = null } = req.query;

  try {
    const client = await appPool.connect();
    try {
      let result;

      if (column_not_tobe_null === "cost_sheet") {
        // Substitution map
        const substitutionMap = {
          M001: ["M028", "M029"],
          M002: ["M001", "M030"],
          M003: ["M024", "M026"],
          M006: ["M031"],
          M0003: ["M039"],
          M0001: ["M032"],
          M036: ["M035"],
          M027: ["M035", "M031"],
          M024: ["M035", "M031"],
        };

        const substitutes = substitutionMap[material_code] || [];

        if (substitutes.length === 0) {
          return res.json([]); // No substitutes → return empty
        }

        const query = `
          SELECT DISTINCT region
          FROM material_price_history
          WHERE region IS NOT NULL
            AND material_code = ANY($1)
          ORDER BY region ASC
        `;

        result = await client.query(query, [substitutes]);
      } else {
        const query = `
          SELECT DISTINCT region  
          FROM material_price_history 
          WHERE region IS NOT NULL 
            AND material_code = $1
            ${column_not_tobe_null
            ? `AND ${column_not_tobe_null} IS NOT NULL`
            : ""
          }
          ORDER BY region ASC
        `;

        result = await client.query(query, [material_code]);
      }

      const regions = result.rows.map((row) => row.region);
      res.json(regions);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error("Error fetching regions:", err);
    res.status(500).json({ error: "Failed to fetch regions" });
  }
});

app.get(`${PREFIX_PATH}/tiles`, authMiddleware(), async (req, res) => {
  // query the database for the tiles
  const client = await appPool.connect();
  const result = await client.query("SELECT * FROM tiles");
  client.release();
  return res.json(result.rows);
});

const priceHistoryUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (req, file, cb) => {
    if (
      file.mimetype === "text/csv" ||
      file.mimetype ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
      file.mimetype === "application/vnd.ms-excel"
    ) {
      cb(null, true);
    } else {
      cb(new Error("Invalid file type. Only CSV and Excel files are allowed."));
    }
  },
});

app.post(
  `${PREFIX_PATH}/upload-price-history`,
  authMiddleware(),
  priceHistoryUpload.single("file"),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const client = await appPool.connect();

    try {
      let records = [];

      // Parse based on file type
      if (req.file.mimetype === "text/csv") {
        // Parse CSV
        const parser = parse({
          columns: true,
          skip_empty_lines: true,
        });

        records = await new Promise((resolve, reject) => {
          const results = [];
          Readable.from(req.file.buffer)
            .pipe(parser)
            .on("data", (data) => results.push(data))
            .on("end", () => resolve(results))
            .on("error", reject);
        });
      } else {
        // Parse Excel
        const workbook = xlsx.read(req.file.buffer);
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        records = xlsx.utils.sheet_to_json(worksheet);
      }

      // Transform and validate records
      const transformedRecords = records.map((record) => {
        const parsedDate = new Date(record.date);
        const dateMonth = `${parsedDate.getFullYear()}-${String(
          parsedDate.getMonth() + 1
        ).padStart(2, "0")}-01`; // YYYY-MM-01

        return {
          material_code: record.material_code,
          date: record.date,
          price_per_uom: record.price_per_uom,
          currency: record.currency,
          region: record.region,
          frequency: record.frequency || null,
          capacity_utilization: record.capacity_utilization || null,
          conversion_spread: record.conversion_spread || null,
          business_cycle: record.business_cycle || null,
          demand_outlook: record.demand_outlook || null,
          supply_disruption: record.supply_disruption || null,
          date_month: dateMonth,
        };
      });

      const invalidRecords = transformedRecords.filter(
        (record) =>
          !record.material_code ||
          !record.date ||
          !record.price_per_uom ||
          !record.currency ||
          !record.region
      );

      if (invalidRecords.length > 0) {
        return res.status(400).json({
          error: "Invalid records found",
          invalidRecords,
        });
      }

      // Insert or update records
      for (const record of transformedRecords) {
        const query = `
                INSERT INTO material_price_history (
				material_code, date, price_per_uom, currency, region,
				frequency, capacity_utilization, conversion_spread,
				business_cycle, demand_outlook, supply_disruption,
				date_month, source
			)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
			ON CONFLICT (material_code, region, date_month)
			DO UPDATE SET
				price_per_uom = EXCLUDED.price_per_uom,
				currency = EXCLUDED.currency,
				region = EXCLUDED.region,
				frequency = EXCLUDED.frequency,
				capacity_utilization = EXCLUDED.capacity_utilization,
				conversion_spread = EXCLUDED.conversion_spread,
				business_cycle = EXCLUDED.business_cycle,
				demand_outlook = EXCLUDED.demand_outlook,
				supply_disruption = EXCLUDED.supply_disruption
            `;

        const values = [
          record.material_code,
          record.date,
          record.price_per_uom,
          record.currency,
          record.region,
          record.frequency,
          record.capacity_utilization,
          record.conversion_spread,
          record.business_cycle,
          record.demand_outlook,
          record.supply_disruption,
          record.date_month,
          "chemanalyst"
        ];

        await client.query(query, values);
      }

      res.json({
        message: "File processed successfully",
        recordsProcessed: transformedRecords.length,
      });
    } catch (error) {
      console.error("Error processing file:", error);
      res.status(500).json({
        error: "Failed to process file",
        details: error.message,
      });
    } finally {
      client.release();
    }
  }
);

app.get(
  `${PREFIX_PATH}/historical-prices`,
  authMiddleware(),
  async (req, res) => {
    try {
      const { material_code, region } = req.query;

      if (!material_code || !region) {
        return res.status(400).json({
          error: "Both material_code and region are required",
        });
      }

      const client = await appPool.connect();
      try {
        const query = `
        SELECT 
          TO_CHAR(TO_DATE(date, 'YYYY-MM-DD'), 'Mon YYYY') AS month,
          price_per_uom AS price,
          region
        FROM material_price_history 
        WHERE material_code = $1 
        AND region = $2
        AND price_per_uom IS NOT NULL
        ORDER BY TO_DATE(date, 'YYYY-MM-DD') ASC
      `;

        const result = await client.query(query, [material_code, region]);

        let key_takeaway = null;
        try {
          const payload = {
            action: "cyclical_pattern",
            material_code: material_code,
            region: region,
          };
          const takeaway = await invokeLambda({
            functionName: process.env.UTILITY_ARN,
            payload: payload,
          });
          key_takeaway = JSON.parse(takeaway.body).key_takeaway;
        } catch (lambdaErr) {
          console.error("Lambda invocation failed:", lambdaErr);
        }

        console.log("key_takeaway:", key_takeaway);

        res.json({
          message: "Historical prices retrieved successfully",
          data: result.rows,
          takeaway: key_takeaway,
        });
      } finally {
        client.release();
      }
    } catch (err) {
      console.error("Error retrieving historical prices:", err);
      res.status(500).json({ error: "Failed to retrieve historical prices" });
    }
  }
);

app.get(
  `${PREFIX_PATH}/procurement-plan`,
  authMiddleware(),
  async (req, res) => {
    const { plant_code, material_code } = req.query;

    if (!plant_code) {
      return res.status(400).json({
        error: "'plant_code' is a required query parameter.",
      });
    }

    const client = await appPool.connect();
    try {
      // 1. Get latest 3 months with price data for the plant (not material)
      const monthsResult = await client.query(
        `
      SELECT DISTINCT DATE_TRUNC('month', date) AS month
      FROM procurement_plans
      WHERE plant_code = $1 AND price IS NOT NULL AND date IS NOT NULL
      ORDER BY month ASC
      LIMIT 3;
      `,
        [plant_code]
      );

      const monthRows = monthsResult.rows;
      if (monthRows.length === 0) {
        return res.json({ message: "No data found", months: [], data: [] });
      }

      const validMonths = monthRows
        .map((r) => r.month)
        .filter((m) => m !== null);
      if (validMonths.length === 0) {
        return res.json({ message: "No data found", months: [], data: [] });
      }

      // Format months for SQL and for labels
      const months = validMonths.map((m) => m.toISOString().slice(0, 7)); // "YYYY-MM"
      const monthLabels = validMonths.map((m) =>
        m
          ? m.toLocaleString("en-US", { month: "short" }) +
          " '" +
          String(m.getFullYear()).slice(-2)
          : ""
      );

      // 2. Build dynamic SQL for selected months
      const selectMonthCols = validMonths
        .map((m, idx) => {
          const monthStr = m.toISOString().slice(0, 7);
          return `
          TO_CHAR(DATE '${monthStr}-01', 'Mon ''YY') AS month${idx + 1}_label,
          TO_CHAR(MAX(CASE 
            WHEN DATE_TRUNC('month', date) = DATE '${monthStr}-01'
            THEN price
          END), 'FM999999.00') AS month_${idx + 1}`;
        })
        .join(",\n");

      let query = `
      SELECT 
        material_code,
        material_description,
        plant_code,
        safety_stock,
        opening_stock,
        ${selectMonthCols}
      FROM procurement_plans
      WHERE plant_code = $1
    `;
      const queryParams = [plant_code];
      if (material_code) {
        query += " AND material_code = $2";
        queryParams.push(material_code);
      }
      query += `
      GROUP BY material_code, material_description, plant_code, safety_stock, opening_stock
      ORDER BY material_code;
    `;

      const dbResult = await client.query(query, queryParams);
      const rows = dbResult.rows;

      // Always use the months from your months query for the labels
      const dynamicLabels = monthLabels;

      // Transform to desired format
      const transformed = rows.map((row) => {
        const base = {
          material_code: row.material_code,
          material_description: row.material_description,
          plant_code: row.plant_code,
          safety_stock: row.safety_stock,
          opening_stock: row.opening_stock,
        };
        dynamicLabels.forEach((label, idx) => {
          base[label] = row[`month_${idx + 1}`];
        });
        return base;
      });

      res.json({
        message: "Query executed successfully",
        data: transformed,
      });
    } catch (err) {
      console.error("Error in /procurement-plan:", err);
      res.status(500).json({ error: "Failed to fetch procurement data" });
    } finally {
      client.release();
    }
  }
);

app.get(`${PREFIX_PATH}/get-plantcode`, authMiddleware(), async (req, res) => {
  const { material_code } = req.query;
  try {
    const client = await appPool.connect();
    try {
      const result = await client.query(
        `
        SELECT DISTINCT plant_code 
        FROM procurement_history 
        WHERE plant_code IS NOT NULL AND material_code = $1 
        ORDER BY plant_code
        `,
        [material_code]
      );
      const plant_codes = result.rows.map((row) => row.plant_code);
      res.json(plant_codes);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error("Error fetching regions:", err);
    res.status(500).json({ error: "Failed to fetch regions" });
  }
});

const newsHighlightUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (req, file, cb) => {
    if (
      file.mimetype === "text/csv" ||
      file.mimetype ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
      file.mimetype === "application/vnd.ms-excel"
    ) {
      cb(null, true);
    } else {
      cb(new Error("Invalid file type. Only CSV and Excel files are allowed."));
    }
  },
});

app.post(
  `${PREFIX_PATH}/upload-news-highlight`,
  authMiddleware(),
  newsHighlightUpload.single("file"),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const client = await appPool.connect();
    try {
      let records = [];

      // Parse based on file type
      if (req.file.mimetype === "text/csv") {
        // Parse CSV
        const parser = parse({
          columns: true,
          skip_empty_lines: true,
        });

        records = await new Promise((resolve, reject) => {
          const results = [];
          Readable.from(req.file.buffer)
            .pipe(parser)
            .on("data", (data) => results.push(data))
            .on("end", () => resolve(results))
            .on("error", reject);
        });
      } else {
        // Parse Excel
        const workbook = xlsx.read(req.file.buffer);
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        records = xlsx.utils.sheet_to_json(worksheet);
      }

      let updatedCount = 0,
        skippedCount = 0,
        notFoundCount = 0;

      for (const record of records) {
        const {
          material_code,
          region,
          title,
          source,
          news_url,
          published_date,
        } = record;

        if (!material_code || !region || !published_date || !title) {
          skippedCount++;
          continue;
        }

        const result = await client.query(
          `SELECT id, news_highlight FROM material_price_history WHERE material_code = $1 AND region = $2 AND date = $3`,
          [material_code, region, published_date]
        );

        if (result.rows.length === 0) {
          notFoundCount++;
          continue;
        }

        const row = result.rows[0];
        let newsHighlightArr = [];

        if (row.news_highlight) {
          try {
            newsHighlightArr =
              typeof row.news_highlight === "string"
                ? JSON.parse(row.news_highlight)
                : row.news_highlight;
          } catch {
            newsHighlightArr = [];
          }
        }

        // Skip if title already exists
        if (
          Array.isArray(newsHighlightArr) &&
          newsHighlightArr.some((item) => item && item.title === title)
        ) {
          skippedCount++;
          continue;
        }

        // Append new news object
        const newNews = {
          title,
          source,
          news_url,
          published_date,
        };

        newsHighlightArr = Array.isArray(newsHighlightArr)
          ? [...newsHighlightArr, newNews]
          : [newNews];

        await client.query(
          `UPDATE material_price_history SET news_highlight = $1 WHERE id = $2`,
          [JSON.stringify(newsHighlightArr), row.id]
        );
        updatedCount++;
      }

      res.json({
        message: "News highlights processed",
        updated: updatedCount,
        skipped: skippedCount,
        notFound: notFoundCount,
      });
    } catch (error) {
      console.error("Error processing news highlights:", error);
      res.status(500).json({
        error: "Failed to process news highlights",
        details: error.message,
      });
    } finally {
      client.release();
    }
  }
);

app.get(
  `${PREFIX_PATH}/minutes-of-meeting`,
  authMiddleware(),
  async (req, res) => {
    const { material_code } = req.query;

    if (!material_code) {
      return res.status(400).json({
        error: "'material_code' is a required query parameter.",
      });
    }

    const client = await appPool.connect();
    try {
      const result = await client.query(
        `SELECT * FROM meeting_minutes WHERE material_code = $1 ORDER BY date DESC`,
        [material_code]
      );

      res.json({
        message: "Query executed successfully",
        data: result.rows,
      });
    } catch (err) {
      console.error("Error fetching supplier negotiations:", err);
      res.status(500).json({ error: "Failed to fetch supplier negotiations" });
    } finally {
      client.release();
    }
  }
);

// Get joint development projects by material_code
app.get(
  `${PREFIX_PATH}/joint-development-projects`,
  authMiddleware(),
  async (req, res) => {
    const { material_code } = req.query;

    if (!material_code) {
      return res.status(400).json({
        error: "'material_code' is a required query parameter.",
      });
    }

    const client = await appPool.connect();
    try {
      const result = await client.query(
        `SELECT * FROM joint_development_projects WHERE material_code = $1 ORDER BY created_at DESC`,
        [material_code]
      );

      res.json({
        message: "Query executed successfully",
        data: result.rows,
      });
    } catch (err) {
      console.error("Error fetching joint development projects:", err);
      res
        .status(500)
        .json({ error: "Failed to fetch joint development projects" });
    } finally {
      client.release();
    }
  }
);

// Get multiple point engagements by material_code
app.get(
  `${PREFIX_PATH}/multiple-point-engagements`,
  authMiddleware(),
  async (req, res) => {
    const { material_code } = req.query;

    if (!material_code) {
      return res.status(400).json({
        error: "'material_code' is a required query parameter.",
      });
    }

    const client = await appPool.connect();
    try {
      const result = await client.query(
        `SELECT * FROM multiple_point_engagements WHERE material_code = $1 ORDER BY date DESC`,
        [material_code]
      );

      res.json({
        message: "Query executed successfully",
        data: result.rows,
      });
    } catch (err) {
      console.error("Error fetching multiple point engagements:", err);
      res
        .status(500)
        .json({ error: "Failed to fetch multiple point engagements" });
    } finally {
      client.release();
    }
  }
);

// Delete Minutes of Meeting by id
app.delete(
  `${PREFIX_PATH}/minutes-of-meeting/:id`,
  authMiddleware(),
  async (req, res) => {
    const { id } = req.params;
    const client = await appPool.connect();
    try {
      const result = await client.query(
        `DELETE FROM meeting_minutes WHERE id = $1 RETURNING *`,
        [id]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: "MOM not found" });
      }
      res.json({ message: "MOM deleted successfully" });
    } catch (err) {
      console.error("Error deleting MOM:", err);
      res.status(500).json({ error: "Failed to delete MOM" });
    } finally {
      client.release();
    }
  }
);

// Delete Joint Development Project by id
app.delete(
  `${PREFIX_PATH}/joint-development-projects/:id`,
  authMiddleware(),
  async (req, res) => {
    const { id } = req.params;
    const client = await appPool.connect();
    try {
      const result = await client.query(
        `DELETE FROM joint_development_projects WHERE id = $1 RETURNING *`,
        [id]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: "JDP not found" });
      }
      res.json({ message: "JDP deleted successfully" });
    } catch (err) {
      console.error("Error deleting JDP:", err);
      res.status(500).json({ error: "Failed to delete JDP" });
    } finally {
      client.release();
    }
  }
);

// Delete Multiple Point Engagement by id
app.delete(
  `${PREFIX_PATH}/multiple-point-engagements/:id`,
  authMiddleware(),
  async (req, res) => {
    const { id } = req.params;
    const client = await appPool.connect();
    try {
      const result = await client.query(
        `DELETE FROM multiple_point_engagements WHERE id = $1 RETURNING *`,
        [id]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: "MPE not found" });
      }
      res.json({ message: "MPE deleted successfully" });
    } catch (err) {
      console.error("Error deleting MPE:", err);
      res.status(500).json({ error: "Failed to delete MPE" });
    } finally {
      client.release();
    }
  }
);

// Update Minutes of Meeting by id
app.put(
  `${PREFIX_PATH}/minutes-of-meeting/:id`,
  authMiddleware(),
  async (req, res) => {
    const { id } = req.params;
    const { date, supplier, link_to_mom, key_takeaway } = req.body;
    const client = await appPool.connect();
    try {
      const result = await client.query(
        `UPDATE meeting_minutes
       SET date = $1, supplier = $2, link_to_mom = $3, key_takeaway = $4
       WHERE id = $5 RETURNING *`,
        [date, supplier, link_to_mom, key_takeaway, id]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: "MOM not found" });
      }
      res.json({ message: "MOM updated successfully", data: result.rows[0] });
    } catch (err) {
      console.error("Error updating MOM:", err);
      res.status(500).json({ error: "Failed to update MOM" });
    } finally {
      client.release();
    }
  }
);

// Update Joint Development Project by id
app.put(
  `${PREFIX_PATH}/joint-development-projects/:id`,
  authMiddleware(),
  async (req, res) => {
    const { id } = req.params;
    const {
      supplier,
      project,
      mom_link,
      key_takeaway,
      next_action_point,
      responsibility,
    } = req.body;
    const client = await appPool.connect();
    try {
      const result = await client.query(
        `UPDATE joint_development_projects
       SET supplier = $1, project = $2, mom_link = $3, key_takeaway = $4, next_action_point = $5, responsibility = $6
       WHERE id = $7 RETURNING *`,
        [
          supplier,
          project,
          mom_link,
          key_takeaway,
          next_action_point,
          responsibility,
          id,
        ]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: "JDP not found" });
      }
      res.json({ message: "JDP updated successfully", data: result.rows[0] });
    } catch (err) {
      console.error("Error updating JDP:", err);
      res.status(500).json({ error: "Failed to update JDP" });
    } finally {
      client.release();
    }
  }
);

// Update Multiple Point Engagement by id
app.put(
  `${PREFIX_PATH}/multiple-point-engagements/:id`,
  authMiddleware(),
  async (req, res) => {
    const { id } = req.params;
    const { date, supplier, event, mom_link, key_takeaway, photos_link } =
      req.body;
    const client = await appPool.connect();
    try {
      const result = await client.query(
        `UPDATE multiple_point_engagements
       SET date = $1, supplier = $2, event = $3, mom_link = $4, key_takeaway = $5, photos_link = $6
       WHERE id = $7 RETURNING *`,
        [date, supplier, event, mom_link, key_takeaway, photos_link, id]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: "MPE not found" });
      }
      res.json({ message: "MPE updated successfully", data: result.rows[0] });
    } catch (err) {
      console.error("Error updating MPE:", err);
      res.status(500).json({ error: "Failed to update MPE" });
    } finally {
      client.release();
    }
  }
);

app.get(
  `${PREFIX_PATH}/correlation-material-price`,
  authMiddleware(),
  async (req, res) => {
    const { material_code, correlated_material_code } = req.query;

    let material_codes = [];

    // If correlated_material_code is provided, use it directly
    if (correlated_material_code) {
      material_codes = [correlated_material_code];
    } else {
      try {
        // Hardcoded API call to get most correlated material
        if (material_code === "M0003") {
          material_codes.push("M039");
        } else {
          const response = await invokeLambda({
            functionName: process.env.CORRELATION_ARN,
            payload: JSON.stringify({ material_code }),
          });
          const data = await response.json();
          if (data.most_correlated_material) {
            material_codes.push(data.most_correlated_material);
          }
        }
      } catch (err) {
        return res
          .status(500)
          .json({ error: "Failed to call Lambda API", details: err.message });
      }
    }

    // Always add the original material_code
    material_codes.push(material_code);

    // Accept both array and comma-separated string
    let codes = Array.isArray(material_codes)
      ? material_codes
      : String(material_codes)
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);

    if (codes.length < 2) {
      return res.status(400).json({
        error: "At least two material codes are required.",
      });
    }

    const client = await appPool.connect();
    try {
      // Get mapping of material_code to material_description
      const descResult = await client.query(
        `SELECT material_code, material_description FROM master_materials WHERE material_code = ANY($1)`,
        [codes]
      );
      const codeToDesc = {};
      descResult.rows.forEach((row) => {
        codeToDesc[row.material_code] = row.material_description;
      });

      const placeholders = codes.map((_, idx) => `$${idx + 1}`).join(",");
      const params = [...codes];

      const query = `
      SELECT TO_CHAR(TO_DATE(date, 'YYYY-MM-DD'), 'Mon YYYY') AS month,
        price_per_uom AS price, region, material_code
      FROM material_price_history
      WHERE material_code IN (${placeholders})
        AND TO_DATE(date, 'YYYY-MM-DD') < CURRENT_DATE
        AND price_per_uom IS NOT NULL
      ORDER BY material_code ASC, TO_DATE(date, 'YYYY-MM-DD') DESC;
      `;

      const result = await client.query(query, params);

      // Group by material_description instead of material_code
      const grouped = {};
      for (const row of result.rows) {
        const desc = codeToDesc[row.material_code] || row.material_code;
        if (!grouped[desc]) {
          grouped[desc] = [];
        }
        grouped[desc].push(row);
      }

      // --- Lambda call for correlation pattern analysis ---
      let key_takeaway = null;
      try {
        const payload = {
          action: "correlation",
          material_codes: codes,
        };
        const lambdaResult = await invokeLambda({
          functionName: process.env.UTILITY_ARN,
          payload: payload,
        });
        // Lambda returns { ... , key_takeaway: ... } in body
        let lambdaBody = lambdaResult.body;
        if (typeof lambdaBody === "string") {
          lambdaBody = JSON.parse(lambdaBody);
        }
        key_takeaway = lambdaBody.key_takeaway || null;
      } catch (lambdaErr) {
        console.error("Lambda invocation failed:", lambdaErr);
      }

      res.json({
        message:
          "Material price history for multiple materials retrieved successfully",
        data: grouped,
        key_takeaway, // <-- now included
      });
    } catch (err) {
      console.error("Error fetching multi material price history:", err);
      res.status(500).json({ error: "Failed to fetch data" });
    } finally {
      client.release();
    }
  }
);

app.post(
  `${PREFIX_PATH}/call-read-email-api`,
  authMiddleware(),
  async (req, res) => {
    const { subject, body, image_urls } = req.body;
    try {
      const response = await invokeLambda({
        functionName: process.env.MAIL_ARN,
        payload: JSON.stringify({ subject, body, image_urls }),
      });
      const data = await response.json();
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: "Failed to call Lambda API" });
    }
  }
);

app.get(`${PREFIX_PATH}/material-substitutes`, async (req, res) => {
  const { material_code, plant_code, region } = req.query;

  if (!material_code || !plant_code || !region) {
    return res.status(400).json({
      error: "'material_code', 'plant_code' and 'region' are required",
    });
  }

  const substitutionMap = {
    M001: ["M028", "M029"],
    M002: ["M001", "M030"],
    M003: ["M024", "M026"],
    M006: ["M031"],
    M0003: ["M039"],
    M0001: ["M032"],
    M036: ["M035"],
    M027: ["M035", "M031"],
    M024: ["M035", "M031"],
  };

  const subtractMap = {
    M027: "M024",
    M024: "M027",
  };

  // Molecular weight mapping
  const molecularWeightMap = {
    M027: { M035: 45, M031: 83 },
    M024: { M035: 45, M031: 83 },
    M0003: { M039: 125 },
    M0001: { M032: 60 },
    M036: { M035: 57 },
  };

  const substitutes = substitutionMap[material_code] || [];
  const subtractMaterialCode = subtractMap[material_code];

  const client = await appPool.connect();
  try {
    // Fetch material name
    const mainMatResult = await client.query(
      `SELECT material_description FROM master_materials WHERE material_code = $1`,
      [material_code]
    );
    const material_name = mainMatResult.rows[0]?.material_description || null;

    const subtractMatResult = await client.query(
      `SELECT material_description FROM master_materials WHERE material_code = $1`,
      [subtractMaterialCode]
    );
    const subtract_material_name =
      subtractMatResult.rows[0]?.material_description || null;

    // Fetch descriptions for substitutes
    const codeToDesc = {};
    if (substitutes && substitutes.length) {
      const descResult = await client.query(
        `SELECT material_code, material_description 
         FROM master_materials WHERE material_code = ANY($1)`,
        [substitutes]
      );
      descResult.rows.forEach((row) => {
        codeToDesc[row.material_code] = row.material_description;
      });
    }

    // Add molecular weight + material name for substitutes
    const substitutesWithMeta = substitutes.map((sub) => ({
      material_code: sub,
      material_name: codeToDesc[sub] || null,
      molecular_weight: molecularWeightMap[material_code]?.[sub] || 100,
    }));

    // Substitutes price history
    let grouped = {};
    if (substitutes && substitutes.length) {
      const placeholders = substitutes.map((_, i) => `$${i + 1}`).join(",");
      const query = `
        SELECT material_code, ROUND(price_per_uom::numeric, 2) AS price_per_uom, date, currency, 
               TO_CHAR(TO_DATE(date, 'YYYY-MM-DD'), 'Mon YYYY') AS month
        FROM material_price_history
        WHERE material_code IN (${placeholders})
          AND region = $${substitutes.length + 1}
          AND TO_DATE(date, 'YYYY-MM-DD') < CURRENT_DATE
          AND TO_DATE(date, 'YYYY-MM-DD') >= CURRENT_DATE - INTERVAL '24 months'
          AND price_per_uom IS NOT NULL
        ORDER BY material_code ASC, TO_DATE(date, 'YYYY-MM-DD') DESC
      `;
      const result = await client.query(query, [...substitutes, region]);

      for (const row of result.rows) {
        const desc = codeToDesc[row.material_code] || row.material_code;
        if (!grouped[desc]) grouped[desc] = {};
        const key = row.month;
        if (
          !grouped[desc][key] ||
          new Date(row.date) > new Date(grouped[desc][key].date)
        ) {
          grouped[desc][key] = row;
        }
      }

      // Convert grouped months to array
      for (const desc in grouped) {
        grouped[desc] = Object.values(grouped[desc]);
      }
    }

    // Main material procurement price history
    const mainMaterialPriceHistory = await client.query(
      `SELECT 
      material_code,
      TO_CHAR(DATE_TRUNC('month', po_date), 'Mon YYYY') AS month,
      DATE_TRUNC('month', po_date) AS po_date,
      SUM(price::numeric * quantity::numeric) / NULLIF(SUM(quantity::numeric), 0) AS price
      FROM procurement_history
      WHERE material_code = $1
      AND plant_code = $2
      AND po_date >= CURRENT_DATE - INTERVAL '24 months'
      AND po_date < CURRENT_DATE
      AND price IS NOT NULL
      AND quantity IS NOT NULL
      GROUP BY material_code, DATE_TRUNC('month', po_date)
      ORDER BY po_date DESC;
      `,
      [material_code, plant_code]
    );

    // Subtract material price history
    let subtractMatHistoryResult = [];
    if (subtractMaterialCode) {
      const subtractMatPriceQuery = `
        SELECT material_code, price_per_uom, date, currency,
               TO_CHAR(TO_DATE(date, 'YYYY-MM-DD'), 'Mon YYYY') AS month
        FROM material_price_history
        WHERE material_code = $1
          AND region = $2
          AND TO_DATE(date, 'YYYY-MM-DD') < CURRENT_DATE
          AND TO_DATE(date, 'YYYY-MM-DD') >= CURRENT_DATE - INTERVAL '24 months'
          AND price_per_uom IS NOT NULL
        ORDER BY TO_DATE(date, 'YYYY-MM-DD') DESC;
      `;
      const subtractMatRes = await client.query(subtractMatPriceQuery, [
        subtractMaterialCode,
        region,
      ]);
      subtractMatHistoryResult = subtractMatRes.rows;
    }

    res.json({
      main_material_code: material_code,
      main_material_name: material_name,
      material_price_history: mainMaterialPriceHistory.rows,
      substitutes: substitutesWithMeta, // <-- updated with name + molecular weight
      raw_materials: grouped,
      subtract_material_code: subtractMaterialCode || null,
      subtract_material_name: subtract_material_name,
      subtract_material_price_history: subtractMatHistoryResult,
    });
  } catch (err) {
    console.error("Error fetching substitute material price history:", err);
    res.status(500).json({ error: "Failed to fetch substitute data" });
  } finally {
    client.release();
  }
});



app.get(
  `${PREFIX_PATH}/procurement-filters`,
  authMiddleware(),
  async (req, res) => {
    const { material_code } = req.query;
    if (!material_code) {
      return res.status(400).json({ error: "'material_code' is required" });
    }

    const client = await appPool.connect();
    try {
      const result = await client.query(
        `
        SELECT DISTINCT 
          buyer_name, 
          EXTRACT(YEAR FROM po_date::date) AS year
        FROM procurement_history
        WHERE material_code = $1
        ORDER BY year DESC, buyer_name ASC
        `,
        [material_code]
      );

      // Group years and buyer_names
      const years = [
        ...new Set(result.rows.map((row) => String(row.year)).filter(Boolean)),
      ];
      const buyer_names = [
        ...new Set(result.rows.map((row) => row.buyer_name).filter(Boolean)),
      ];

      res.json({ years, buyer_names });
    } catch (err) {
      console.error("Error fetching procurement filters:", err);
      res.status(500).json({ error: "Failed to fetch filters" });
    } finally {
      client.release();
    }
  }
);

app.get(
  `${PREFIX_PATH}/procurement-history`,
  authMiddleware(),
  async (req, res) => {
    const { material_code, buyer_name, year } = req.query;
    if (!material_code) {
      return res.status(400).json({ error: "'material_code' is required" });
    }

    let query = `
      SELECT *
      FROM procurement_history
      WHERE material_code = $1
    `;
    const params = [material_code];
    let idx = 2;

    if (buyer_name) {
      query += ` AND buyer_name = $${idx++}`;
      params.push(buyer_name);
    }
    if (year) {
      query += ` AND EXTRACT(YEAR FROM po_date::date) = $${idx++}`;
      params.push(year);
    }
    query += " ORDER BY po_date ASC";

    const client = await appPool.connect();
    try {
      const result = await client.query(query, params);
      res.json({ data: result.rows });
    } catch (err) {
      console.error("Error fetching procurement history:", err);
      res.status(500).json({ error: "Failed to fetch procurement history" });
    } finally {
      client.release();
    }
  }
);

app.get(
  `${PREFIX_PATH}/inventory-levels`,
  authMiddleware(),
  async (req, res) => {
    const { material_code } = req.query;
    if (!material_code) {
      return res.status(400).json({ error: "'material_code' is required" });
    }

    const client = await appPool.connect();
    try {
      const result = await client.query(
        `
        SELECT 
          batch_number,
          location,
          quantity,
          status,
          material_code,
          region,
          transaction_uom
        FROM inventory_level
        WHERE material_code = $1
        ORDER BY created_at DESC
        `,
        [material_code]
      );

      res.json({
        message: "Query executed successfully",
        data: result.rows,
      });
    } catch (err) {
      console.error("Error fetching inventory level:", err);
      res.status(500).json({ error: "Failed to fetch inventory level" });
    } finally {
      client.release();
    }
  }
);

app.get(
  `${PREFIX_PATH}/vendor-wise-action-plan`,
  authMiddleware(),
  async (req, res) => {
    const { material_code } = req.query;
    if (!material_code) {
      return res.status(400).json({ error: "'material_code' is required" });
    }

    const client = await appPool.connect();
    try {
      const result = await client.query(
        `
        SELECT 
          open_po,
          vendor,
          pending_quantity,
          schedule,
          remarks
        FROM vendor_wise_action_plan
        WHERE material_code = $1
        ORDER BY schedule ASC
        `,
        [material_code]
      );

      res.json({
        message: "Query executed successfully",
        data: result.rows,
      });
    } catch (err) {
      console.error("Error fetching vendor wise action plan:", err);
      res
        .status(500)
        .json({ error: "Failed to fetch vendor wise action plan" });
    } finally {
      client.release();
    }
  }
);

app.get(`${PREFIX_PATH}/vendor-key-information`, async (req, res) => {
  const { material_code } = req.query;

  if (!material_code) {
    return res.status(400).json({
      error: "'material_code' is a required query parameter.",
    });
  }

  const client = await appPool.connect();
  try {
    const dbResult = await client.query(
      `
      SELECT
        supplier_name,
        supplier_site,
        material_code,
        capacity,
        capacity_expansion_plans,
        fta_benefit,
        remarks
      FROM vendor_key_information
      WHERE material_code = $1
      ORDER BY supplier_name, supplier_site;
      `,
      [material_code]
    );

    const vendors = dbResult.rows.map((row) => ({
      supplier_name: row.supplier_name,
      supplier_site: row.supplier_site,
      material_code: row.material_code,
      capacity: row.capacity,
      capacity_expansion_plans: row.capacity_expansion_plans,
      fta_benefit: row.fta_benefit,
      remarks: row.remarks,
    }));

    res.json(vendors);
  } catch (err) {
    console.error("Error in /vendor-key-information:", err);
    res.status(500).json({ error: "Failed to fetch vendor key information" });
  } finally {
    client.release();
  }
});

app.get(`${PREFIX_PATH}/get-vendors`, async (req, res) => {
  const { material_code } = req.query;
  const client = await appPool.connect();
  try {
    const dbResult = await client.query(
      `
      SELECT DISTINCT supplier_name
      FROM procurement_history
      WHERE material_code = $1
      ORDER BY supplier_name;
      `,
      [material_code]
    );

    const vendors = dbResult.rows.map((row) => row.supplier_name);

    res.json(vendors);
  } catch (err) {
    console.error("Error in /get-vendors:", err);
    res.status(500).json({ error: "Failed to fetch vendor key information" });
  } finally {
    client.release();
  }
});

app.put(`${PREFIX_PATH}/vendor-key-information`, async (req, res) => {
  const {
    material_code,
    supplier_name,
    supplier_site,
    capacity_mn_tons,
    capacity_expansion_plans,
    fta_benefit,
    remarks,
  } = req.body;

  if (!material_code || !supplier_name || !supplier_site) {
    return res.status(400).json({ error: "Missing required identifiers." });
  }

  const client = await appPool.connect();
  try {
    const result = await client.query(
      `
      UPDATE vendor_key_information
      SET
        capacity = $1,
        capacity_expansion_plans = $2,
        fta_benefit = $3,
        remarks = $4,
        updated_at = CURRENT_TIMESTAMP
      WHERE material_code = $5
        AND supplier_name = $6
        AND supplier_site = $7
      RETURNING *;
      `,
      [
        capacity_mn_tons,
        capacity_expansion_plans,
        fta_benefit,
        remarks,
        material_code,
        supplier_name,
        supplier_site,
      ]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "No matching record found." });
    }

    res.json({
      message: "Vendor info updated successfully",
      data: result.rows[0],
    });
  } catch (err) {
    console.error("Error updating vendor_key_information:", err);
    res.status(500).json({ error: "Failed to update vendor info" });
  } finally {
    client.release();
  }
});

app.get(`${PREFIX_PATH}/fact-pack`, authMiddleware(), async (req, res) => {
  const { material_code } = req.query;
  if (!material_code) {
    return res.status(400).json({ error: "'material_code' is required" });
  }

  const client = await appPool.connect();
  try {
    const result = await client.query(
      `
        select fp.*,COALESCE(u.name, SPLIT_PART('rudresha.gangaswamaiah.cont@scmmax.com', '@', 1)) as prepared_by_name  
        from fact-pack fp 
        left join users u on (u.id = fp.id )
        WHERE fp.material_code = $1
        ORDER BY date desc
        `,
      [material_code]
    );

    const rowsWithSignedUrls = await Promise.all(
      result.rows.map(async (row) => {
        row.ppt_link = await generateSignedUrl(row.ppt_link);
        return row;
      })
    );

    res.json({
      message: "Query executed successfully",
      data: rowsWithSignedUrls,
    });
  } catch (err) {
    console.error("Error fetching vendor wise action plan:", err);
    res.status(500).json({ error: "Failed to fetch vendor wise action plan" });
  } finally {
    client.release();
  }
});

app.post(
  `${PREFIX_PATH}/fact-pack-upload-pdf`,
  authMiddleware(),
  upload.single("file"),
  async (req, res) => {
    const client = await appPool.connect();
    const file = req.file;
    const { materialCode } = req.body;
    const originalFileName = file?.originalname;
    const fileExtention =
      (originalFileName && originalFileName.split(".").pop()) || "pdf";
    const fileName = `${uuidv4()}.${fileExtention}`;
    let insertedId = null;
    const pdfKey = `factPack/${fileName}`;

    try {
      if (!file) {
        return res.status(400).json({ error: "No PDF uploaded" });
      }

      if (!materialCode) {
        return res.status(400).json({ error: "Material code is required" });
      }

      const userId = req.auth.userId;
      const fileContent = fs.readFileSync(file.path);
      const fileHash = crypto
        .createHash("sha256")
        .update(fileContent)
        .digest("hex");

      const existingFile = await client.query(
        "SELECT id FROM fact-pack WHERE ppt_hash = $1",
        [fileHash]
      );

      if (existingFile.rows.length > 0) {
        fs.unlinkSync(file.path);
        return res
          .status(400)
          .json({ error: "An identical PDF file already exists" });
      }

      const result = await client.query(
        "INSERT INTO fact-pack (date, prepared_by, ppt_link, key_highlights, ppt_hash, material_code) VALUES (now(), $1, $2, $3, $4, $5) RETURNING id",
        [userId, pdfKey, null, fileHash, materialCode]
      );
      insertedId = result.rows[0].id;

      const command = new PutObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: pdfKey,
        Body: fileContent,
        ContentType: mime.lookup(fileName) || "application/octet-stream",
        Metadata: {
          rowid: insertedId.toString(),
        },
      });

      await s3.send(command);

      fs.unlinkSync(file.path);

      res.json({
        message: "PDF uploaded successfully",
        pdfKey,
        id: insertedId,
        status: "processing",
      });
    } catch (err) {
      console.error("Error uploading PDF:", err);

      if (insertedId) {
        await client.query("UPDATE status SET status = $1 WHERE id = $2", [
          "failed",
          insertedId,
        ]);
      }

      res
        .status(500)
        .json({ error: "Failed to upload PDF", details: err.message });
    } finally {
      client.release();
    }
  }
);

app.post(
  `${PREFIX_PATH}/process-quotations`,
  authMiddleware(),
  async (req, res) => {
    try {
      const { files } = req.body; // Expecting array of base64-encoded PDFs

      if (!files || !Array.isArray(files) || files.length === 0) {
        return res
          .status(400)
          .json({ error: "No files provided or invalid format" });
      }

      // Prepare payload for your Lambda function (exact format your Lambda expects)
      const payload = {
        body: JSON.stringify({ files }),
      };

      console.log("Calling Lambda Function URL with payload:", payload);

      response = await invokeLambda({
        functionName: process.env.QUOTE_ARN,
        payload: JSON.stringify(payload),
      });

      if (!response.ok) {
        console.error(
          "Lambda function error:",
          response.status,
          response.statusText
        );
        return res.status(500).json({
          error: "Lambda function failed",
          details: `${response.status} ${response.statusText}`,
        });
      }

      // Parse Lambda response
      const responseData = await response.json();
      console.log("Lambda response:", responseData);

      // Store results in database - using your Lambda's data structure
      const client = await appPool.connect();
      try {
        const savedQuotations = [];

        if (
          responseData.processed_data &&
          Array.isArray(responseData.processed_data)
        ) {
          for (const quotation of responseData.processed_data) {
            // Handle pricing (could be string, number, or array)
            let price = 0;
            if (typeof quotation.pricing === "number") {
              price = quotation.pricing;
            } else if (typeof quotation.pricing === "string") {
              price = parseFloat(quotation.pricing) || 0;
            } else if (
              Array.isArray(quotation.pricing) &&
              quotation.pricing.length > 0
            ) {
              price = parseFloat(quotation.pricing[0]) || 0;
            }

            // Handle country of origin (could be string or array)
            let origin = "";
            if (Array.isArray(quotation.country_of_origin)) {
              origin = quotation.country_of_origin.join(", ");
            } else if (typeof quotation.country_of_origin === "string") {
              origin = quotation.country_of_origin;
            }

            const result = await client.query(
              `INSERT INTO quotations (vendor_name, material_code, price_per_unit, currency, country_of_origin, quote_date, user_id) 
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
              [
                quotation.vendor_name || "Unknown Vendor",
                quotation.material_code || "Unknown Material",
                price,
                quotation.currency || "USD",
                origin,
                new Date(),
                req.auth.userId,
              ]
            );

            savedQuotations.push({
              id: result.rows[0].id,
              vendor: quotation.vendor_name,
              material: quotation.material_code,
              price: price,
              currency: quotation.currency,
              origin: origin,
            });
          }
        }

        res.json({
          message: responseData.message,
          quotations: savedQuotations,
          count: savedQuotations.length,
          total_processed: responseData.processed_count,
          total_files: responseData.total_files,
          analysis: responseData.analysis,
          excel_generated: responseData.excel_generated,
        });
      } finally {
        client.release();
      }
    } catch (error) {
      console.error("Error processing quotations:", error);
      res.status(500).json({
        error: "Failed to process quotations",
        details: error.message,
      });
    }
  }
);

app.get(`${PREFIX_PATH}/quotations`, authMiddleware(), async (req, res) => {
  try {
    const { material, limit = 50 } = req.query;

    const client = await appPool.connect();
    try {
      let query = `
        SELECT id, vendor_name, material_code, price_per_unit, currency, country_of_origin, quote_date 
        FROM quotations 
        WHERE user_id = $1
      `;
      const params = [req.auth.userId];

      if (material) {
        query += ` AND LOWER(material_code) LIKE LOWER($2)`;
        params.push(`%${material}%`);
      }

      query += ` ORDER BY quote_date DESC LIMIT $${params.length + 1}`;
      params.push(parseInt(limit));

      const result = await client.query(query, params);

      res.json({
        message: "Quotations retrieved successfully",
        quotations: result.rows,
        count: result.rows.length,
      });
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("Error retrieving quotations:", error);
    res.status(500).json({
      error: "Failed to retrieve quotations",
      details: error.message,
    });
  }
});

app.get(
  `${PREFIX_PATH}/quotation-analysis`,
  authMiddleware(),
  async (req, res) => {
    try {
      const { material } = req.query;

      const client = await appPool.connect();
      try {
        let query = `
        SELECT vendor_name, material_code, price_per_unit, currency, country_of_origin, quote_date 
        FROM quotations 
        WHERE user_id = $1
      `;
        const params = [req.auth.userId];

        if (material) {
          query += ` AND LOWER(material_code) LIKE LOWER($2)`;
          params.push(`%${material}%`);
        }

        query += ` ORDER BY price_per_unit ASC`;

        const result = await client.query(query, params);
        const quotations = result.rows;

        if (quotations.length === 0) {
          return res.json({
            message: "No quotations found",
            analysis: null,
          });
        }

        // Create analysis similar to your Lambda function
        const bestChoice = quotations[0]; // Lowest price
        const priceComparison = quotations.map((quote) => {
          const difference =
            ((quote.price_per_unit - bestChoice.price_per_unit) /
              bestChoice.price_per_unit) *
            100;
          return {
            vendor_name: quote.vendor_name,
            material_code: quote.material_code,
            price_per_unit: quote.price_per_unit,
            currency: quote.currency,
            difference_percentage: Math.round(difference * 100) / 100,
          };
        });

        const analysis = {
          best_choice: bestChoice,
          price_comparison: priceComparison,
          recommendation: `Based on the price comparison, ${bestChoice.vendor_name} offers the best value for ${bestChoice.material_code} at ${bestChoice.price_per_unit} ${bestChoice.currency}.`,
        };

        if (quotations.length > 1) {
          const secondBest = quotations[1];
          const priceDifference =
            ((secondBest.price_per_unit - bestChoice.price_per_unit) /
              bestChoice.price_per_unit) *
            100;
          analysis.recommendation += ` This is ${Math.round(priceDifference * 100) / 100
            }% lower than the next best option from ${secondBest.vendor_name}.`;
        }

        res.json({
          message: "Analysis completed successfully",
          analysis: analysis,
          total_quotations: quotations.length,
        });
      } finally {
        client.release();
      }
    } catch (error) {
      console.error("Error generating analysis:", error);
      res.status(500).json({
        error: "Failed to generate analysis",
        details: error.message,
      });
    }
  }
);

app.get(`${PREFIX_PATH}/trade-data`, authMiddleware(), async (req, res) => {
  try {
    const { material, year } = req.query;
    const client = await appPool.connect();
    try {
      const query = `
        select * from procurement_history where material_code = $1 and EXTRACT(YEAR FROM po_date) = $2;
      `;
      const result = await client.query(query, [material, year]);

      const monthMap = [
        "jan",
        "feb",
        "mar",
        "apr",
        "may",
        "jun",
        "jul",
        "aug",
        "sep",
        "oct",
        "nov",
        "dec",
      ];

      // Combine quantity and price in one object per supplier
      const supplierMap = {};
      result.rows.forEach((item) => {
        const date = new Date(item.po_date);
        const monthKey = monthMap[date.getMonth()];
        const supplier = item.supplier_name;

        if (!supplierMap[supplier]) {
          supplierMap[supplier] = {
            supplier_name: supplier,
            grand_total_qty: 0,
            grand_total_price: 0,
            _grand_price_qty_sum: 0, // for overall weighted avg
            _grand_qty_sum: 0,
            // For each month, store qty and price*qty
            _months: {},
          };
        }

        const quantity = parseFloat(item.quantity);
        const price = parseFloat(item.price);

        // Initialize month if not present
        if (!supplierMap[supplier]._months[monthKey]) {
          supplierMap[supplier]._months[monthKey] = {
            qty: 0,
            price_qty_sum: 0,
          };
        }

        supplierMap[supplier]._months[monthKey].qty += quantity;
        supplierMap[supplier]._months[monthKey].price_qty_sum +=
          price * quantity;

        // For grand total weighted avg
        supplierMap[supplier]._grand_qty_sum += quantity;
        supplierMap[supplier]._grand_price_qty_sum += price * quantity;
      });

      // Now, flatten the structure for frontend and calculate weighted averages
      const finalData = [];
      Object.values(supplierMap).forEach((supplier) => {
        const row = {
          supplier_name: supplier.supplier_name,
          grand_total_qty: supplier._grand_qty_sum,
          grand_total_price:
            supplier._grand_qty_sum > 0
              ? supplier._grand_price_qty_sum / supplier._grand_qty_sum
              : 0,
        };

        monthMap.forEach((month) => {
          const monthData = supplier._months[month];
          row[`${month}_qty`] = monthData ? monthData.qty : 0;
          row[`${month}_price`] =
            monthData && monthData.qty > 0
              ? monthData.price_qty_sum / monthData.qty
              : 0;
        });

        finalData.push(row);
      });

      res.json({
        message: "Query executed successfully",
        data: finalData,
      });
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("Error retrieving trade data:", error);
    res.status(500).json({
      error: "Failed to retrieve trade data",
      details: error.message,
    });
  }
});

app.post(
  `${PREFIX_PATH}/upload-quotation-pdf`,
  authMiddleware(),
  upload.array("files", 10),
  async (req, res) => {
    const client = await appPool.connect();
    const files = req.files;
    const { materialCode } = req.body;

    if (!files || files.length === 0) {
      return res.status(400).json({ error: "No PDF files uploaded" });
    }

    if (!materialCode) {
      return res.status(400).json({ error: "Material code is required" });
    }

    const userId = req.auth.userId;
    const batchId = uuidv4();
    const insertedRows = [];

    try {
      for (const file of files) {
        const originalFileName = file.originalname;
        const fileExt = originalFileName.split(".").pop() || "pdf";
        const fileName = `${uuidv4()}.${fileExt}`;
        const pdfKey = `quoteCompare/${fileName}`;
        const fileContent = fs.readFileSync(file.path);

        // Insert into DB
        const result = await client.query(
          "INSERT INTO quotations (material_code, vendor_name, price_per_unit, currency, country_of_origin, quote_date, user_id, pdf_key, batch_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id",
          [materialCode, "", 0, "", "", new Date(), userId, pdfKey, batchId]
        );

        const insertedId = result.rows[0].id;
        insertedRows.push({ id: insertedId, pdfKey });

        // Upload to S3 with metadata
        const command = new PutObjectCommand({
          Bucket: process.env.S3_BUCKET,
          Key: pdfKey,
          Body: fileContent,
          ContentType: mime.lookup(fileName) || "application/pdf",
          Metadata: {
            rowid: insertedId.toString(),
            batchid: batchId,
          },
        });

        await s3.send(command);
        fs.unlinkSync(file.path); // Clean up local file
      }

      // Trigger Lambda function to process the uploaded PDFs
      const payload = JSON.stringify({
        body: {
          batch_id: batchId,
          files: insertedRows,
        },
      });
      console.log("Invoking Lambda function with payload:", payload);
      const lambdaResponse = await invokeLambda({
        functionName: process.env.QUOTE_ARN,
        payload: payload,
      });

      console.log("Lambda response:", lambdaResponse);

      res.json({
        message: "PDFs uploaded successfully",
        batchId,
        files: insertedRows,
        lambdaResponse,
      });
    } catch (err) {
      console.error("Error uploading quotation PDFs:", err);
      res.status(500).json({
        error: "Failed to upload quotation PDFs",
        details: err.message,
      });
    } finally {
      client.release();
    }
  }
);

app.get(`${PREFIX_PATH}/supplier-trend`, authMiddleware(), async (req, res) => {
  const { material_code, year } = req.query;

  if (!material_code || !year) {
    return res.status(400).json({
      error: "'material_code' and 'year' are required query parameters.",
    });
  }

  const client = await appPool.connect();
  try {
    // Fetch all procurement records for the material and year
    const result = await client.query(
      `
        SELECT 
          supplier_name,
          TO_CHAR(po_date, 'Mon YYYY') AS month,
          price::numeric
        FROM procurement_history
        WHERE material_code = $1
          AND EXTRACT(YEAR FROM po_date) = $2
          AND price IS NOT NULL
        ORDER BY po_date ASC
        `,
      [material_code, year]
    );

    // Group by supplier and month, calculate average price per month per supplier
    const supplierMap = {};
    for (const row of result.rows) {
      const supplier = row.supplier_name || "Unknown Supplier";
      const month = row.month;
      const price = parseFloat(row.price);

      if (!supplierMap[supplier]) {
        supplierMap[supplier] = {};
      }
      if (!supplierMap[supplier][month]) {
        supplierMap[supplier][month] = [];
      }
      supplierMap[supplier][month].push(price);
    }

    // Format as requested
    const response = Object.entries(supplierMap).map(([name, monthObj]) => ({
      name,
      prices: Object.fromEntries(
        Object.entries(monthObj).map(([month, prices]) => [
          month,
          prices.length > 1
            ? prices.reduce((a, b) => a + b, 0) / prices.length
            : prices[0],
        ])
      ),
    }));

    res.json({
      message: "Supplier trend data retrieved successfully",
      data: response,
    });
  } catch (err) {
    console.error("Error fetching supplier trend data:", err);
    res.status(500).json({ error: "Failed to fetch supplier trend data" });
  } finally {
    client.release();
  }
});

app.get(
  `${PREFIX_PATH}/price-history-trend`,
  authMiddleware(),
  async (req, res) => {
    const { material_code, year } = req.query;

    if (!material_code || !year) {
      return res.status(400).json({
        error: "'material_code' and 'year' are required query parameters.",
      });
    }

    const client = await appPool.connect();
    try {
      // Fetch all price history for the material and year
      const result = await client.query(
        `
        SELECT 
          region,
          TO_CHAR(TO_DATE(date, 'YYYY-MM-DD'), 'Mon YYYY') AS month,
          price_per_uom::numeric AS price
        FROM material_price_history
        WHERE material_code = $1
          AND EXTRACT(YEAR FROM TO_DATE(date, 'YYYY-MM-DD')) = $2
          AND (price_per_uom IS NOT NULL OR forecasted_average_value IS NOT NULL)
        ORDER BY region ASC, TO_DATE(date, 'YYYY-MM-DD') ASC
        `,
        [material_code, year]
      );

      // Group by region, aggregate by month (average if multiple per month)
      const regionMap = {};
      for (const row of result.rows) {
        const region = row.region || "Unknown Region";
        const month = row.month;
        const price = parseFloat(row.price);

        if (!regionMap[region]) regionMap[region] = {};
        if (!regionMap[region][month]) regionMap[region][month] = [];
        regionMap[region][month].push(price);
      }

      // Format as requested
      const response = Object.entries(regionMap).map(([region, monthObj]) => ({
        name: `Market Price - ${region}`,
        prices: Object.fromEntries(
          Object.entries(monthObj).map(([month, prices]) => [
            month,
            prices.length > 1
              ? prices.reduce((a, b) => a + b, 0) / prices.length
              : prices[0],
          ])
        ),
      }));

      res.json({
        message: "Price history trend data retrieved successfully",
        data: response,
      });
    } catch (err) {
      console.error("Error fetching price history trend data:", err);
      res
        .status(500)
        .json({ error: "Failed to fetch price history trend data" });
    } finally {
      client.release();
    }
  }
);

// Porter's Five Forces Analysis endpoint
app.get(
  `${PREFIX_PATH}/porters-analysis`,
  authMiddleware(),
  async (req, res) => {
    const { material_code } = req.query;

    if (!material_code) {
      return res.status(400).json({ error: "'material_code' is required" });
    }

    const client = await appPool.connect();
    try {
      // Step 1: Check if recent analysis exists
      const dbResult = await client.query(
        `
      SELECT * FROM porters_analysis
      WHERE material_code = $1 AND analysis_date >= NOW() - INTERVAL '7 days'
      LIMIT 1
      `,
        [material_code]
      );

      if (dbResult.rowCount > 0) {
        return res.json(dbResult.rows[0].analysis_json);
      }

      // Step 2: Fetch from Lambda (LLM)
      const payload = { action: "porters_analysis", material_code };
      const lambdaResponse = await invokeLambda({
        functionName: process.env.UTILITY_ARN,
        payload,
      });

      let responseBody = lambdaResponse.body;
      if (typeof responseBody === "string") {
        try {
          responseBody = JSON.parse(responseBody);
        } catch (e) {
          return res.status(500).json({ error: "Invalid response from LLM" });
        }
      }

      // Step 3: Save or update in database
      await client.query(
        `
      INSERT INTO porters_analysis (material_code, material_name, analysis_json, analysis_date, updated_at)
      VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
      ON CONFLICT (material_code)
      DO UPDATE SET
        material_name = EXCLUDED.material_name,
        analysis_json = EXCLUDED.analysis_json,
        analysis_date = EXCLUDED.analysis_date,
        updated_at = CURRENT_TIMESTAMP
      `,
        [
          responseBody.material_code,
          responseBody.material_name,
          JSON.stringify(responseBody),
          responseBody.analysis_date || new Date().toISOString(),
        ]
      );

      res.json(responseBody);
    } catch (err) {
      console.error("Error in /porters-analysis:", err);
      res
        .status(500)
        .json({ error: "Failed to fetch or store Porter's analysis" });
    } finally {
      client.release();
    }
  }
);

app.post(
  `${PREFIX_PATH}/upsert-news-highlight`,
  authMiddleware(),
  upload.array("files", 10),
  async (req, res) => {
    const { title, published_date, news_url, material_code } = req.body;
    if (!title || !published_date || !material_code) {
      return res
        .status(400)
        .json({ message: "title, published_date, and material are required" });
    }
    try {
      const payload = {
        action: "analyze_news_tags",
        title: title,
        material_code: material_code,
      };
      const lambdaResponse = await invokeLambda({
        functionName: process.env.UTILITY_ARN,
        payload,
      });

      let tags = [];
      if (lambdaResponse && lambdaResponse.body) {
        let responseBody = lambdaResponse.body;
        if (typeof responseBody === "string") {
          try {
            responseBody = JSON.parse(responseBody);
          } catch (e) {
            console.error("Failed to parse Lambda response:", e);
          }
        }
        tags = responseBody.tags || [];
      }

      const result = await upsertNewsHighlights([
        {
          title,
          published_date,
          newslink: news_url,
          material: material_code,
          tags: tags,
        },
      ]);
      res.json({ message: "News highlight upserted with tags", result, tags });
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: "Upsert failed", error: err.message });
    }
  }
);

const uploadNews = multer({ storage: multer.memoryStorage() });

app.post(
  `${PREFIX_PATH}/upload-news-file`,
  authMiddleware(),
  uploadNews.single("file"),
  async (req, res) => {
    try {
      const file = req.file;
      if (!file) return res.status(400).json({ message: "No file uploaded" });

      // Use UUID to avoid special characters in filename (same as market research reports)
      const key = `news/${uuidv4()}.pdf`;

      const command = new PutObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: key,
        Body: file.buffer,
        ContentType: file.mimetype,
      });
      await s3.send(command);

      res.json({ message: "File uploaded", key });
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: "Upload failed", error: err.message });
    }
  }
);

app.get(`${PREFIX_PATH}/negotiation-objectives`, async (req, res) => {
  const { vendor_name, date } = req.query;

  if (!vendor_name || !date) {
    return res.status(400).json({
      error: "Missing required query parameters: vendor_name and date",
    });
  }

  const client = await appPool.connect();
  try {
    const result = await client.query(
      `
      SELECT *
      FROM negotiation_objectives
      WHERE vendor_name = $1 AND date = $2
      LIMIT 1;
      `,
      [vendor_name, date]
    );

    const materialCodeResult = await client.query(
      `
      SELECT DISTINCT material_code
      FROM procurement_history
      WHERE supplier_name = $1;
      `,
      [vendor_name]
    );

    const materialCodes =
      materialCodeResult.rows?.map((row) => row.material_code) || [];

    let materialsMap = new Map();
    if (materialCodes.length > 0) {
      const placeholders = materialCodes.map((_, i) => `$${i + 1}`).join(", ");
      const materialsResult = await client.query(
        `
        SELECT material_code, material_description
        FROM master_materials
        WHERE material_code IN (${placeholders});
        `,
        materialCodes
      );

      materialsResult.rows.forEach(({ material_code, material_description }) => {
        materialsMap.set(material_code, material_description);
      });
    }

    const tcoArray = [];
    // Placeholder for now
    tcoArray.push({
      materialName: "",
      pastPeriod: "",
      current: "",
      forecast: "",
    });

    // Pick first row (LIMIT 1 ensures max 1 row)
    const dbRow = result.rows[0];

    let negotiationData;
    if (!dbRow) {
      // No record → return default structure
      negotiationData = {
        objectives: {
          tco: tcoArray,
          cleanSheetPrice: {
            routeA: { pastPeriod: "", current: "", forecast: "" },
            routeB: { pastPeriod: "", current: "", forecast: "" },
          },
          importExportData: {
            import: { pastPeriod: "", current: "", forecast: "" },
            export: { pastPeriod: "", current: "", forecast: "" },
          },
          targetNegotiation: { min: "", max: "" },
          wishlists: {
            wishlist: {
              paymentTerms: { levers: "", remarks: "" },
              security: { levers: "", remarks: "" },
            },
            concession: {
              paymentTerms: { levers: "", remarks: "" },
              security: { levers: "", remarks: "" },
            },
          },
          objective: "",
        },
        material_code: materialCodes.length === 1 ? materialCodes[0] : null,
        vendor_name,
        date,
      };
    } else {
      // Use existing DB row
      negotiationData = dbRow;
      if (
        !negotiationData.objectives ||
        typeof negotiationData.objectives !== "object"
      ) {
        negotiationData.objectives = {};
      }
    }

    // Always ensure tco array is present
    negotiationData.objectives.tco = tcoArray;

    return res.json(negotiationData);
  } catch (err) {
    console.error("Error fetching negotiation objectives:", err);
    res.status(500).json({ error: "Failed to fetch data" });
  } finally {
    client.release();
  }
});



app.get(`${PREFIX_PATH}/negotiation-recommendations`, async (req, res) => {
  const { vendor_name, date } = req.query;

  if (!vendor_name || !date) {
    return res.status(400).json({
      error: "Missing required query parameters: vendor_name and date",
    });
  }

  const client = await appPool.connect();
  try {
    // Fetch existing row for same vendor & month
    const result = await client.query(
      `
      SELECT strategy, market_update
      FROM negotiation_recommendations
      WHERE vendor_name = $1 
        AND month_start = DATE_TRUNC('month', $2::date)::date
      LIMIT 1;
      `,
      [vendor_name, date]
    );

    let strategy = result.rows[0]?.strategy || {};
    let marketUpdate = result.rows[0]?.market_update || {};

    const hasAvoids = strategy.whatWeWantToAvoid && strategy.whatTheyWantToAvoid;
    const hasQuestionsToAsk = !!marketUpdate.questionsToAsk;

    // Helpers
    const formatAvoidsArray = (arr) =>
      arr.length ? arr.map((item) => `• ${item}`).join("\n") : null;
    const formatQuestionsArray = (arr) =>
      arr.length ? arr.map((item) => `• ${item}`).join("\n") : null;

    // If missing -> call Lambda
    if (!result.rows[0] || !hasAvoids || !hasQuestionsToAsk) {
      try {
        const lambdaPayload = {
          action: "negotiation_avoids",
          vendor: vendor_name,
          date,
        };

        const lambdaResponse = await invokeLambda({
          functionName: process.env.UTILITY_ARN,
          payload: lambdaPayload,
        });

        let responseBody = lambdaResponse.body;
        if (typeof responseBody === "string") {
          responseBody = JSON.parse(responseBody);
        }

        if (!hasAvoids) {
          strategy.whatWeWantToAvoid = formatAvoidsArray(
            responseBody.strategy?.buyerAvoid || []
          );
          strategy.whatTheyWantToAvoid = formatAvoidsArray(
            responseBody.strategy?.supplierAvoid || []
          );
        }

        if (!hasQuestionsToAsk) {
          const questionsArr = responseBody.marketUpdate?.questionsToAsk || [];
          marketUpdate.questionsToAsk = formatQuestionsArray(questionsArr);
        }

        // Upsert into negotiation_recommendations
        await client.query(
          `
          INSERT INTO negotiation_recommendations 
            (vendor_name, date, month_start, strategy, market_update, updated_at)
          VALUES 
            ($1, $2, DATE_TRUNC('month', $2::date)::date, $3::jsonb, $4::jsonb, CURRENT_TIMESTAMP)
          ON CONFLICT (vendor_name, month_start)
          DO UPDATE SET 
            strategy = EXCLUDED.strategy,
            market_update = EXCLUDED.market_update,
            updated_at = CURRENT_TIMESTAMP
          RETURNING *;
          `,
          [
            vendor_name,
            date,
            JSON.stringify(strategy),
            JSON.stringify(marketUpdate),
          ]
        );
      } catch (err) {
        console.error("Error fetching data from Lambda:", err);
      }
    }

    return res.json({
      vendor_name,
      date,
      strategy,
      marketUpdate,
    });
  } catch (err) {
    console.error("Error fetching negotiation recommendations:", err);
    res.status(500).json({ error: "Failed to fetch negotiation recommendations" });
  } finally {
    client.release();
  }
});

app.get(`${PREFIX_PATH}/refresh-recommendation`, async (req, res) => {
  const { vendor_name, date } = req.query;

  if (!vendor_name || !date) {
    return res.status(400).json({
      error: "Missing required body parameters: vendor_name and date",
    });
  }

  const client = await appPool.connect();
  try {
    // Check existing row
    const result = await client.query(
      `
      SELECT *
      FROM negotiation_objectives
      WHERE vendor_name = $1 AND date = $2
      LIMIT 1;
      `,
      [vendor_name, date]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: "No negotiation objectives found to refresh",
      });
    }

    const dbRow = result.rows[0];
    let negotiationData = dbRow;

    if (
      !negotiationData.objectives ||
      typeof negotiationData.objectives !== "object"
    ) {
      negotiationData.objectives = {};
    }

    // Always call Lambda to regenerate avoids + questions
    const lambdaPayload = {
      action: "negotiation_avoids",
      vendor: vendor_name,
      date,
      material_code: negotiationData.material_code || null,
    };

    const lambdaResponse = await invokeLambda({
      functionName: process.env.UTILITY_ARN,
      payload: lambdaPayload,
    });

    let responseBody = lambdaResponse.body;
    if (typeof responseBody === "string") {
      responseBody = JSON.parse(responseBody);
    }

    const formatArray = (arr) => arr.map((item) => `• ${item}`).join("\n");

    // Overwrite values
    negotiationData.objectives.strategy = {
      ...negotiationData.objectives.strategy,
      whatWeWantToAvoid: formatArray(
        responseBody.strategy?.buyerAvoid || responseBody.buyerAvoid || []
      ),
      whatTheyWantToAvoid: formatArray(
        responseBody.strategy?.supplierAvoid ||
        responseBody.supplierAvoid ||
        []
      ),
    };

    negotiationData.objectives.marketUpdate = {
      ...negotiationData.objectives.marketUpdate,
      questionsToAsk: formatArray(
        responseBody.marketUpdate?.questionsToAsk ||
        responseBody.questionsToAsk ||
        []
      ),
    };

    // Update DB
    const updateResult = await client.query(
      `
      UPDATE negotiation_objectives
      SET objectives = $3::jsonb,
          updated_at = CURRENT_TIMESTAMP
      WHERE vendor_name = $1 AND date = $2
      RETURNING *;
      `,
      [vendor_name, date, JSON.stringify(negotiationData.objectives)]
    );

    return res.json(updateResult.rows[0]);
  } catch (err) {
    console.error("Error refreshing negotiation objectives:", err);
    res.status(500).json({ error: "Failed to refresh negotiation objectives" });
  } finally {
    client.release();
  }
});





app.get(`${PREFIX_PATH}/tco-prices`, async (req, res) => {
  const { vendor_name, date, region } = req.query;

  if (!vendor_name || !date) {
    return res.status(400).json({
      error: "Missing required query parameters: vendor_name and date",
    });
  }

  const refDate = new Date(date);
  if (isNaN(refDate.getTime())) {
    return res.status(400).json({ error: "Invalid date format" });
  }

  const client = await appPool.connect();
  try {
    const materialCodeResult = await client.query(
      `
      SELECT DISTINCT material_code
      FROM procurement_history
      WHERE supplier_name = $1;
      `,
      [vendor_name]
    );

    const materialCodes =
      materialCodeResult.rows?.map((row) => row.material_code) || [];

    let materialsMap = new Map();
    if (materialCodes.length > 0) {
      const placeholders = materialCodes.map((_, i) => `$${i + 1}`).join(", ");
      const materialsResult = await client.query(
        `
        SELECT material_code, material_description
        FROM master_materials
        WHERE material_code IN (${placeholders});
        `,
        materialCodes
      );

      materialsResult.rows.forEach(({ material_code, material_description }) => {
        materialsMap.set(material_code, material_description);
      });
    }

    const tcoArray = [];
    console.log("Using reference date:", refDate.toISOString());

    for (const code of materialCodes) {
      const prices = await calculateTcoPrices(client, code, refDate, region);
      tcoArray.push({
        materialName: materialsMap.get(code) || code,
        pastPeriod: prices.pastPeriod,
        current: prices.current,
        forecast: prices.forecast,
      });
    }

    if (tcoArray.length === 0) {
      tcoArray.push({
        materialName: "",
        pastPeriod: "",
        current: "",
        forecast: "",
      });
    }

    return res.json({
      vendor_name,
      date,
      tco: tcoArray,
    });
  } catch (err) {
    console.error("Error fetching TCO prices:", err);
    res.status(500).json({ error: "Failed to fetch data" });
  } finally {
    client.release();
  }
});


async function calculateTcoPrices(client, materialCode, referenceDate, region) {
  const baseDate = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  if (isNaN(baseDate.getTime())) {
    throw new Error("Invalid referenceDate");
  }

  const getYearMonth = (date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

  // Calculate M0 (current month), M-1 (previous month), M-2 (previous to previous month)
  const currentMonthDate = new Date(baseDate.getFullYear(), baseDate.getMonth(), 1);       // M0
  const prevMonthDate = new Date(baseDate.getFullYear(), baseDate.getMonth() - 1, 1);      // M-1
  const prevPrevMonthDate = new Date(baseDate.getFullYear(), baseDate.getMonth() - 2, 1);  // M-2

  const currentMonthStr = getYearMonth(currentMonthDate);
  const prevMonthStr = getYearMonth(prevMonthDate);
  const prevPrevMonthStr = getYearMonth(prevPrevMonthDate);

  // Define date range for query (from start of M-2 to end of M0)
  const startDateISO = new Date(prevPrevMonthDate.getFullYear(), prevPrevMonthDate.getMonth(), 1).toISOString();
  const endDateISO = new Date(currentMonthDate.getFullYear(), currentMonthDate.getMonth() + 1, 0, 23, 59, 59).toISOString();

  const priceQuery = `
    SELECT price_per_uom, forecasted_average_value, date_month
    FROM material_price_history
    WHERE material_code = $1
    AND region = $2
      AND date_month >= $3
      AND date_month <= $4
    ORDER BY date_month ASC
  `;

  const priceResult = await client.query(priceQuery, [materialCode, region, startDateISO, endDateISO]);

  // Group data by year-month
  const groupByMonth = {};
  priceResult.rows.forEach(row => {
    const ym = getYearMonth(new Date(row.date_month));
    if (!groupByMonth[ym]) groupByMonth[ym] = [];
    groupByMonth[ym].push(row);
  });

  console.log("priceResult", priceResult)

  console.log("groupByMonth", groupByMonth)

  // Helper to calculate average of an array of numbers
  const average = (arr) => arr.length ? (arr.reduce((acc, val) => acc + val, 0) / arr.length) : 0;

  // Calculate Past Period (M-2) average of price_per_uom
  let pastPeriod = "";
  console.log("prevPrevMonthStr", prevPrevMonthStr)
  if (groupByMonth[prevPrevMonthStr]) {
    const values = groupByMonth[prevPrevMonthStr]
      .map(r => Number(r.price_per_uom))
      .filter(v => !isNaN(v));
    if (values.length > 0) pastPeriod = average(values).toFixed(2);
  }

  // Calculate Current (M-1) average of price_per_uom
  let current = "";
  console.log("prevMonthStr", prevMonthStr)

  if (groupByMonth[prevMonthStr]) {
    const values = groupByMonth[prevMonthStr]
      .map(r => Number(r.price_per_uom))
      .filter(v => !isNaN(v));
    if (values.length > 0) current = average(values).toFixed(2);
  }

  // Calculate Forecast (M0) average of forecasted_average_value
  let forecast = "";
  console.log("currentMonthStr", currentMonthStr)

  if (groupByMonth[currentMonthStr]) {
    const values = groupByMonth[currentMonthStr]
      .map(r => Number(r.forecasted_average_value))
      .filter(v => !isNaN(v));
    if (values.length > 0) forecast = average(values).toFixed(2);
  }

  return { pastPeriod, current, forecast };
}


app.get(
  `${PREFIX_PATH}/target-negotiation`,
  authMiddleware(),
  async (req, res) => {
    const { material_code, date, vendor_name } = req.query;
    if (!material_code || !date) {
      return res.status(400).json({ error: "material_code and date required" });
    }

    // --- Safe Date Parsing ---
    const [year, month, day] = date.split("-").map(Number);
    if (!year || !month || !day) {
      return res
        .status(400)
        .json({ error: "Invalid date format, expected YYYY-MM-DD" });
    }
    const refDate = new Date(year, month - 1, day); // local-safe

    const prevMonthDate = new Date(year, month - 2, day);


    const client = await appPool.connect();
    try {
      // 1️⃣ Check if already cached in negotiation_objectives
      const existing = await client.query(
        `SELECT objectives
         FROM negotiation_objectives
         WHERE material_code = $1 AND date = $2 AND vendor_name = $3`,
        [material_code, date, vendor_name]
      );

      if (existing.rows.length > 0) {
        const objectives = existing.rows[0].objectives;
        if (objectives?.target_negotiation) {
          console.log("✅ Returning cached target_negotiation from DB");
          return res.json(objectives.target_negotiation);
        }
      }

      // 2️⃣ Otherwise calculate fresh
      console.log("⚙️ Calculating fresh target_negotiation...");

      const refYear = year;
      const refMonth = month;
      const prevDate = new Date(refDate);
      prevDate.setMonth(prevDate.getMonth() - 1);
      const prevYear = prevDate.getFullYear();
      const prevMonth = prevDate.getMonth() + 1;
      const prevMonthYearStr =
        prevDate.toLocaleString("en-US", { month: "short" }) + "-" + prevYear;

      // --- Material Price History ---
      const mphResult = await client.query(
        `
        SELECT 
          MIN(price_per_uom::numeric) AS min_price_per_uom,
          MAX(price_per_uom::numeric) AS max_price_per_uom
        FROM material_price_history
        WHERE material_code = $1
          AND EXTRACT(YEAR FROM date::timestamp) = $2
          AND EXTRACT(MONTH FROM date::timestamp) = $3
          AND region = 'Asia-Pacific'
          AND price_per_uom IS NOT NULL
        `,
        [material_code, refYear, refMonth]
      );

      // --- Import Data ---
      const importResult = await client.query(
        `
        SELECT 
          MIN(price_per_quantity::numeric) AS min_import_price,
          AVG(price_per_quantity::numeric) AS avg_import_price
        FROM import_data
        WHERE material_code = $1
          AND month_year = $2
          AND price_per_quantity IS NOT NULL
        `,
        [material_code, prevMonthYearStr]
      );

      // --- Export Data ---
      const exportResult = await client.query(
        `
        SELECT 
          MIN(price_per_quantity::numeric) AS min_export_price,
          AVG(price_per_quantity::numeric) AS avg_export_price
        FROM export_data
        WHERE material_code = $1
          AND month_year = $2
          AND price_per_quantity IS NOT NULL
        `,
        [material_code, prevMonthYearStr]
      );

      const mphRow = mphResult.rows[0] || {};
      const impRow = importResult.rows[0] || {};
      const exRow = exportResult.rows[0] || {};

      const mphMin = parseFloat(mphRow.min_price_per_uom) || null;
      const mphMax = parseFloat(mphRow.max_price_per_uom) || null;
      const importMin = parseFloat(impRow.min_import_price) || null;
      const importAvg = parseFloat(impRow.avg_import_price) || null;
      const exportMin = parseFloat(exRow.min_export_price) || null;
      const exportAvg = parseFloat(exRow.avg_export_price) || null;

      let should_be_price = null;
      try {
        const responseData = await calculateShouldBePrice(
          client,
          material_code,
          prevMonthDate
        );
        const sb = parseFloat(responseData?.should_be_price);
        should_be_price = Number.isFinite(sb) ? sb : null;
      } catch (err) {
        console.warn("⚠️ Should-be price error:", err.message);
      }

      const valid = (v) =>
        typeof v === "number" && Number.isFinite(v) && v !== 0;

      // ---- MIN Formula ----
      const minCandidates = [
        { source: "Should-be cost", value: should_be_price },
        { source: "Min import price of previous month", value: importMin },
        { source: "Min export price of previous month", value: exportMin },
        { source: "Min material price history price", value: mphMin },
      ].filter((c) => valid(c.value));

      const minEntry =
        minCandidates.length > 0
          ? minCandidates.reduce((a, b) => (a.value < b.value ? a : b))
          : null;

      // ---- MAX Formula ----
      const maxCandidates = [
        { source: "Max material price history", value: mphMax },
        { source: "Avg import price of last month", value: importAvg },
        { source: "Avg export price of previous month", value: exportAvg },
      ].filter((c) => valid(c.value));

      const maxEntry =
        maxCandidates.length > 0
          ? maxCandidates.reduce((a, b) => (a.value < b.value ? a : b))
          : null;

      const targetNegotiation = {
        min_value: minEntry ? Math.round(minEntry.value * 100) / 100 : null,
        min_source: minEntry ? minEntry.source : null,
        max_value: maxEntry ? Math.round(maxEntry.value * 100) / 100 : null,
        max_source: maxEntry ? maxEntry.source : null,
      };
      res.json(targetNegotiation);
    } catch (e) {
      console.error("❌ Error in target-negotiation:", e);
      res
        .status(500)
        .json({ error: "Failed to execute query", message: e.message });
    } finally {
      client.release();
    }
  }
);




app.get(`${PREFIX_PATH}/should-be-price`, async (req, res) => {
  const { material_code, date } = req.query;

  if (!material_code || !date) {
    return res.status(400).json({
      error: "Missing required query parameters: material_code and date",
    });
  }

  const client = await appPool.connect();

  try {
    const inputDate = new Date(date);
    if (isNaN(inputDate.getTime())) {
      return res.status(400).json({ error: "Invalid date format" });
    }

    const getYearMonth = (date) =>
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

    // Calculate months M-2 (past period), M-1 (current), M0 (forecast)
    const pastPeriodMonth = getYearMonth(new Date(inputDate.getFullYear(), inputDate.getMonth() - 2, 1));
    const currentMonth = getYearMonth(new Date(inputDate.getFullYear(), inputDate.getMonth() - 1, 1));
    const forecastMonth = getYearMonth(new Date(inputDate.getFullYear(), inputDate.getMonth(), 1));

    // Fetch data for each month
    const pastPeriodData = await calculateShouldBePrice(client, material_code, `${pastPeriodMonth}-01`);
    const currentData = await calculateShouldBePrice(client, material_code, `${currentMonth}-01`);
    const forecastData = await calculateShouldBePrice(client, material_code, `${forecastMonth}-01`);

    res.json({
      material_code,
      input_date: date,
      pastPeriod: pastPeriodData.should_be_price,
      current: currentData.should_be_price,
      forecast: forecastData.should_be_price,
      pastPeriodData: pastPeriodData,
      currentData: currentData,
      forecastData: forecastData
    });
  } catch (err) {
    console.error("Error fetching should be price:", err);
    res.status(500).json({ error: "Failed to fetch should be price" });
  } finally {
    client.release();
  }
});



async function calculateShouldBePrice(client, material_code, target_date) {
  const substitutionMap = {
    M001: ["M028", "M029"],
    M002: ["M001", "M030"],
    M003: ["M024", "M026"],
    M006: ["M031"],
    M0003: ["M039"],
    M0001: ["M032"],
    M036: ["M035"],
    M027: ["M035", "M031"],
    M024: ["M035", "M031"],
  };

  // Consumption map (per kg of finished material)
  const consumptionMap = {
    M039: 1.25,  // explicit
    M032: 0.60,
    M035: 0.57,
  };

  const substitutes = substitutionMap[material_code];
  if (!substitutes || substitutes.length === 0) {
    throw new Error("No substitutes found for material: " + material_code);
  }

  const mainMaterialQuery = `
    SELECT 
      TO_CHAR(DATE_TRUNC('month', po_date), 'YYYY-MM') AS month,
      SUM(price::numeric * quantity::numeric) / NULLIF(SUM(quantity::numeric), 0) AS price
    FROM procurement_history
    WHERE material_code = $1
      AND po_date >= CURRENT_DATE - INTERVAL '24 months'
      AND po_date < CURRENT_DATE
      AND price IS NOT NULL
      AND quantity IS NOT NULL
    GROUP BY DATE_TRUNC('month', po_date)
    ORDER BY month;
  `;
  const mainResult = await client.query(mainMaterialQuery, [material_code]);

  const placeholders = substitutes.map((_, idx) => `$${idx + 1}`).join(", ");
  const rawMaterialQuery = `
    SELECT 
      material_code,
      TO_CHAR(TO_DATE(date, 'YYYY-MM-DD'), 'YYYY-MM') AS month,
      AVG(price_per_uom::numeric) AS price
    FROM material_price_history
    WHERE material_code IN (${placeholders})
      AND TO_DATE(date, 'YYYY-MM-DD') >= CURRENT_DATE - INTERVAL '24 months'
      AND TO_DATE(date, 'YYYY-MM-DD') < CURRENT_DATE
      AND price_per_uom IS NOT NULL
    GROUP BY material_code, month
    ORDER BY month;
  `;
  const rawResult = await client.query(rawMaterialQuery, substitutes);

  // Adjust prices with consumption factors
  const rawByMonth = {};
  rawResult.rows.forEach(({ material_code, month, price }) => {
    const basePrice = parseFloat(price);
    // pick consumption from map, fallback to 1.25
    const consumption = consumptionMap[material_code] || 1.25;

    const adjustedPrice = basePrice * consumption;
    if (!rawByMonth[month]) rawByMonth[month] = 0;
    rawByMonth[month] += adjustedPrice;
  });

  const result = [];
  for (const row of mainResult.rows) {
    const { month, price: mainPrice } = row;
    const rawTotal = rawByMonth[month] || 0;
    const delta = parseFloat(mainPrice) - rawTotal;

    result.push({
      month,
      main_price: parseFloat(mainPrice),
      raw_total_price: rawTotal,
      delta,
    });
  }

  if (result.length === 0) {
    return { monthly_data: [], should_be_price: null };
  }

  // ✅ Only consider positive deltas
  const positiveDeltas = result
    .map(r => r.delta)
    .filter(d => d > 0);

  const minDeltaValue = positiveDeltas.length > 0
    ? Math.min(...positiveDeltas)
    : 0;

  const targetMonth = new Date(target_date).toISOString().slice(0, 7);
  const targetMonthData = result.find((r) => r.month === targetMonth);
  if (!targetMonthData) {
    return { monthly_data: result, should_be_price: null };
  }

  const shouldBePrice = targetMonthData.raw_total_price + minDeltaValue;

  return {
    monthly_data: result,
    min_delta_value: minDeltaValue,
    target_month: targetMonth,
    target_raw_total_price: targetMonthData.raw_total_price,
    should_be_price: shouldBePrice,
  };
}


app.post(`${PREFIX_PATH}/create-negotiation-objectives`, async (req, res) => {
  const { vendor_name, date, objectives, material_code } = req.body;

  if (!vendor_name || !date || !objectives || !material_code) {
    return res.status(400).json({
      error: "vendor_name, date, objectives, and material_code are required",
    });
  }

  const client = await appPool.connect();
  try {
    await client.query("BEGIN");

    const result = await client.query(
      `
      INSERT INTO negotiation_objectives (vendor_name, date, objectives, updated_at, material_code)
      VALUES ($1, $2, $3::jsonb, CURRENT_TIMESTAMP, $4)
      ON CONFLICT (vendor_name, date)
      DO UPDATE SET
        objectives = EXCLUDED.objectives,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *;
      `,
      [vendor_name, date, JSON.stringify(objectives), material_code]
    );

    const savedObjectives = result.rows[0];

    const { strategy, marketUpdate } = objectives;

    if (strategy || marketUpdate) {
      await client.query(
        `
  INSERT INTO negotiation_recommendations 
    (vendor_name, date, month_start, strategy, market_update, updated_at)
  VALUES 
    ($1, $2, DATE_TRUNC('month', $2::date)::date, $3::jsonb, $4::jsonb, CURRENT_TIMESTAMP)
  ON CONFLICT (vendor_name, month_start)
  DO UPDATE SET
    strategy = EXCLUDED.strategy,
    market_update = EXCLUDED.market_update,
    updated_at = CURRENT_TIMESTAMP;
  `,
        [
          vendor_name,
          date,
          strategy ? JSON.stringify(strategy) : JSON.stringify({}),
          marketUpdate ? JSON.stringify(marketUpdate) : JSON.stringify({})
        ]
      );

    }

    await client.query("COMMIT");

    res.json({
      message: "Upsert successful",
      data: savedObjectives,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error in upsert negotiation objectives + recommendations:", err);
    res.status(500).json({ error: "Failed to insert or update data" });
  } finally {
    client.release();
  }
});


app.put(
  `${PREFIX_PATH}/shutdown-tracking`,
  authMiddleware(),
  async (req, res) => {
    const { material_code, region, date, shutdown_from, shutdown_to } =
      req.body;

    if (!material_code || !region || !date) {
      return res.status(400).json({
        error:
          "Fields 'material_code', 'region', and 'date' are required in the body.",
      });
    }

    if (shutdown_from === undefined && shutdown_to === undefined) {
      return res.status(400).json({
        error:
          "At least one of 'shutdown_from' or 'shutdown_to' must be provided.",
      });
    }

    const client = await appPool.connect();
    try {
      // Build dynamic SET clause
      const updates = [];
      const values = [];
      let idx = 1;

      if (shutdown_from !== undefined) {
        updates.push(`shutdown_from = $${idx++}`);
        values.push(shutdown_from);
      }
      if (shutdown_to !== undefined) {
        updates.push(`shutdown_to = $${idx++}`);
        values.push(shutdown_to);
      }

      // Add WHERE clause identifiers
      values.push(material_code, region, date);

      const updateQuery = `
        UPDATE shutdown_tracker
        SET ${updates.join(", ")}
        WHERE material_code = $${idx++} AND region = $${idx++} AND date = $${idx}
        RETURNING *
      `;

      const dbResult = await client.query(updateQuery, values);

      if (dbResult.rowCount === 0) {
        return res.status(404).json({ error: "No record found to update." });
      }

      res.json({
        message: "Shutdown tracking updated.",
        updated: dbResult.rows[0],
      });
    } catch (err) {
      console.error("Error in PUT /shutdown-tracking:", err);
      res.status(500).json({ error: "Failed to update shutdown tracking" });
    } finally {
      client.release();
    }
  }
);

app.get(
  `${PREFIX_PATH}/seasonality-trends`,
  authMiddleware(),
  async (req, res) => {
    const { material_code, region } = req.query;
    if (!material_code || !region) {
      return res.status(400).json({
        error:
          "Both 'material_code' and 'region' are required query parameters.",
      });
    }
    const client = await appPool.connect();
    try {
      // 1. Get all relevant price records
      const result = await client.query(
        `SELECT 
        TO_CHAR(TO_DATE(date, 'YYYY-MM-DD'), 'Mon') AS month,
        EXTRACT(YEAR FROM TO_DATE(date, 'YYYY-MM-DD')) AS year,
        price_per_uom::numeric AS price
      FROM material_price_history
      WHERE material_code = $1 AND region = $2 AND price_per_uom IS NOT NULL
      ORDER BY year ASC, month ASC`,
        [material_code, region]
      );
      const rows = result.rows;

      // 2. Get all available years for this material/region
      const yearsResult = await client.query(
        `SELECT DISTINCT EXTRACT(YEAR FROM TO_DATE(date, 'YYYY-MM-DD')) AS year
       FROM material_price_history
       WHERE material_code = $1 AND region = $2 AND price_per_uom IS NOT NULL
       ORDER BY year ASC`,
        [material_code, region]
      );
      const years = yearsResult.rows
        .map((r) => parseInt(r.year))
        .filter(Boolean);

      // 3. Get all available regions for this material
      const regionsResult = await client.query(
        `SELECT DISTINCT region FROM material_price_history WHERE material_code = $1 AND region IS NOT NULL ORDER BY region ASC`,
        [material_code]
      );
      const regions = regionsResult.rows.map((r) => r.region);

      // 4. Pivot data: months as rows, years as columns
      const monthOrder = [
        "Jan",
        "Feb",
        "Mar",
        "Apr",
        "May",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Oct",
        "Nov",
        "Dec",
      ];
      const monthMap = {};
      for (const m of monthOrder) monthMap[m] = { month: m };
      for (const row of rows) {
        if (monthMap[row.month]) {
          monthMap[row.month][row.year] = row.price;
        }
      }
      const months = monthOrder.map((m) => monthMap[m]);

      res.json({ months, years, regions });
    } catch (err) {
      console.error("Error in /seasonality-trends:", err);
      res
        .status(500)
        .json({ error: "Failed to fetch seasonality trends data" });
    } finally {
      client.release();
    }
  }
);

app.post(
  `${PREFIX_PATH}/upload-spend-analysis`,
  authMiddleware(),
  priceHistoryUpload.single("file"),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const client = await appPool.connect();

    try {
      let records = [];

      // Parse CSV or XLSX
      if (req.file.mimetype === "text/csv") {
        const parser = parse({ columns: true, skip_empty_lines: true });
        records = await new Promise((resolve, reject) => {
          const results = [];
          Readable.from(req.file.buffer)
            .pipe(parser)
            .on("data", (data) => results.push(data))
            .on("end", () => resolve(results))
            .on("error", reject);
        });
      } else {
        const workbook = xlsx.read(req.file.buffer);
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        records = xlsx.utils.sheet_to_json(worksheet);
      }

      const tableColumns = [
        "plant_code",
        "location_desc",
        "po_number",
        "po_date",
        "buyer_name",
        "supplier_id",
        "supplier_name",
        "supplier_site",
        "material_code",
        "item_description",
        "quantity",
        "uom",
        "currency",
        "exchange_rate",
        "price",
        "payment_term",
        "base_price_fc",
        "freight_terms_dsp",
        "ship_via_lookup_code",
        "fob_dsp",
      ];

      // Generate row_hash and transform
      const transformedRecords = records.map((record) => {
        const cleanRecord = {};

        for (const col of tableColumns) {
          const raw = record[col];
          if (raw === undefined || raw === null || raw === "") {
            cleanRecord[col] = null;
          } else if (col === "po_date") {
            cleanRecord[col] = new Date(raw);
          } else {
            cleanRecord[col] = typeof raw === "string" ? raw.trim() : raw;
          }
        }

        const concat = tableColumns
          .map((col) => (cleanRecord[col] !== null ? cleanRecord[col] : ""))
          .join("|");

        const row_hash = crypto
          .createHash("sha256")
          .update(concat)
          .digest("hex");
        return { ...cleanRecord, row_hash };
      });

      // Validate required fields
      const invalidRecords = transformedRecords.filter(
        (r) => !r.plant_code || !r.po_number || !r.material_code || !r.price
      );

      if (invalidRecords.length > 0) {
        return res.status(400).json({
          error: "Missing required fields in some records",
          invalidRecords,
        });
      }

      // Insert or update
      for (const record of transformedRecords) {
        const keys = Object.keys(record).filter((k) => record[k] !== null);
        const values = keys.map((k) => record[k]);
        const placeholders = keys.map((_, i) => `$${i + 1}`).join(", ");

        const updateAssignments = keys
          .filter((key) => key !== "row_hash")
          .map((key) => `${key} = EXCLUDED.${key}`)
          .join(", ");

        const query = `
          INSERT INTO procurement_history (${keys.join(", ")})
          VALUES (${placeholders})
          ON CONFLICT (row_hash)
          DO UPDATE SET ${updateAssignments};
        `;

        await client.query(query, values);
      }

      res.json({
        message: "Spend analysis uploaded successfully",
        recordsProcessed: transformedRecords.length,
      });
    } catch (error) {
      console.error("Error uploading spend analysis:", error);
      res
        .status(500)
        .json({ error: "Internal server error", details: error.message });
    } finally {
      client.release();
    }
  }
);


app.get(
  `${PREFIX_PATH}/get-export-price`,
  authMiddleware(),
  async (req, res) => {
    const client = await appPool.connect();
    const { material_code, date } = req.query;

    if (!material_code || !date) {
      return res.status(400).json({
        error: "Missing required query parameters: material_code and date",
      });
    }

    const inputDate = new Date(date);
    if (isNaN(inputDate.getTime())) {
      return res.status(400).json({ error: "Invalid date format" });
    }

    // Format "Mon-YYYY"
    const getMonthYearStr = (d) => {
      const month = d.toLocaleString("en-US", { month: "short" });
      const year = d.getFullYear();
      return `${month}-${year}`;
    };


    // Target months: M-2, M-1, M0
    const m2Str = getMonthYearStr(new Date(inputDate.getFullYear(), inputDate.getMonth() - 2, 1));
    const m1Str = getMonthYearStr(new Date(inputDate.getFullYear(), inputDate.getMonth() - 1, 1));
    const m0Str = getMonthYearStr(new Date(inputDate.getFullYear(), inputDate.getMonth(), 1));

    try {
      // Query all export data for given material_code and relevant months
      const query = `
        SELECT month_year, price_per_quantity
        FROM export_data
        WHERE material_code = $1
          AND month_year IN ($2, $3, $4)
        ORDER BY month_year ASC
      `;
      const params = [material_code, m2Str, m1Str, m0Str];
      const { rows } = await client.query(query, params);

      // Map months to price
      const dataMap = {};
      rows.forEach((row) => {
        dataMap[row.month_year] = row.price_per_quantity;
      });

      res.json({
        material_code,
        input_date: date,
        pastPeriod: dataMap[m2Str] ?? null,
        current: dataMap[m1Str] ?? null,
        forecast: dataMap[m0Str] ?? null,
        labels: {
          pastPeriod: m2Str,
          current: m1Str,
          forecast: m0Str,
        },
      });
    } catch (err) {
      res.status(500).json({ error: "Database query failed", details: err.message });
    } finally {
      client.release();
    }
  }
);


app.get(
  `${PREFIX_PATH}/get-import-price`,
  authMiddleware(),
  async (req, res) => {
    const client = await appPool.connect();
    const { material_code, date } = req.query;

    if (!material_code || !date) {
      return res.status(400).json({
        error: "Missing required query parameters: material_code and date",
      });
    }

    const inputDate = new Date(date);
    if (isNaN(inputDate.getTime())) {
      return res.status(400).json({ error: "Invalid date format" });
    }

    // Format "Mon-YYYY"
    const getMonthYearStr = (d) => {
      const month = d.toLocaleString("en-US", { month: "short" });
      const year = d.getFullYear();
      return `${month}-${year}`;
    };


    // Target months: M-2, M-1, M0
    const m2Str = getMonthYearStr(new Date(inputDate.getFullYear(), inputDate.getMonth() - 2, 1));
    const m1Str = getMonthYearStr(new Date(inputDate.getFullYear(), inputDate.getMonth() - 1, 1));
    const m0Str = getMonthYearStr(new Date(inputDate.getFullYear(), inputDate.getMonth(), 1));

    try {
      // Query all export data for given material_code and relevant months
      const query = `
        SELECT month_year, price_per_quantity
        FROM import_data
        WHERE material_code = $1
          AND month_year IN ($2, $3, $4)
        ORDER BY month_year ASC
      `;
      const params = [material_code, m2Str, m1Str, m0Str];
      const { rows } = await client.query(query, params);

      // Map months to price
      const dataMap = {};
      rows.forEach((row) => {
        dataMap[row.month_year] = row.price_per_quantity;
      });

      res.json({
        material_code,
        input_date: date,
        pastPeriod: dataMap[m2Str] ?? null,
        current: dataMap[m1Str] ?? null,
        forecast: dataMap[m0Str] ?? null,
        labels: {
          pastPeriod: m2Str,
          current: m1Str,
          forecast: m0Str,
        },
      });
    } catch (err) {
      res.status(500).json({ error: "Database query failed", details: err.message });
    } finally {
      client.release();
    }
  }
);

app.get(
  `${PREFIX_PATH}/get-export-data`,
  authMiddleware(),
  async (req, res) => {
    const client = await appPool.connect();
    const { material_code, region, year } = req.query;
    let query = 'SELECT * FROM export_data WHERE 1=1';
    const params = [];
    let paramIdx = 1;

    if (material_code) {
      query += ` AND material_code = $${paramIdx++}`;
      params.push(material_code);
    }
    if (region) {
      query += ` AND region = $${paramIdx++}`;
      params.push(region);
    }
    if (year) {
      query += ` AND SUBSTRING(month_year FROM LENGTH(month_year) - 3 FOR 4) = $${paramIdx++}`;
      params.push(year);
    }

    try {
      const { rows } = await client.query(query, params);
      res.json({ rows });
    } catch (err) {
      res.status(500).json({ error: 'Database query failed', details: err.message });
    }
  }
);




// Error handling
app.use((req, res, next) => {
  return res.status(404).json({
    error: "Not Found",
  });
});

app.use((err, req, res, next) => {
  console.error(err);
  if (err.name === "UnauthorizedError") {
    return res.status(401).json({ error: "Invalid token" });
  } else {
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

export const handler = serverless(app);
