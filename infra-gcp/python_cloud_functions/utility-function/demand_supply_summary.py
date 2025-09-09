import os
import json
import psycopg2
from psycopg2.extras import RealDictCursor
import google.generativeai as genai

# ---- Gemini Setup ----
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY")
genai.configure(api_key=GEMINI_API_KEY)
model = genai.GenerativeModel("gemini-1.5-pro")

# ---- DB Class ----
class DatabaseManager:
    def __init__(self):
        self.conn = None
        self.cursor = None

    def connect(self):
        try:
            self.conn = psycopg2.connect(
                host=os.environ.get("DB_HOST"),
                database=os.environ.get("DB_NAME"),
                user=os.environ.get("DB_USER"),
                password=os.environ.get("DB_PASSWORD"),
                port=os.environ.get("DB_PORT"),
                sslmode="require",
                connect_timeout=10
            )
            self.cursor = self.conn.cursor(cursor_factory=RealDictCursor)
            print("Database connection established")
            return True
        except Exception as e:
            print(f"Database connection error: {e}")
            return False

    def execute(self, query, params=None):
        try:
            self.cursor.execute(query, params)
            return self.cursor
        except Exception as e:
            print(f"Query execution error: {e}")
            return None

    def commit(self):
        if self.conn:
            self.conn.commit()

    def rollback(self):
        if self.conn:
            self.conn.rollback()

    def disconnect(self):
        if self.cursor:
            self.cursor.close()
        if self.conn:
            self.conn.close()


# ---- Utility Functions ----

def safe_load_json(raw_field):
    if raw_field is None:
        return []
    if isinstance(raw_field, str):
        try:
            return json.loads(raw_field)
        except json.JSONDecodeError as e:
            print(f"JSON decode error: {e}")
            return []
    if isinstance(raw_field, list):
        return raw_field
    return []

def build_prompt(factors: list, summary_type: str) -> str:
    bullets = ""
    for factor in factors:
        if 'title' in factor and factor['title']:
            bullets += f"- {factor['title']}\n"
    prompt = (
        f"You are a commodity market analyst.\n\n"
        f"Below are recent {summary_type} factors for a material:\n"
        f"{bullets or 'No significant factors.'}\n\n"
        f"Please write a concise summary (one or two sentences) highlighting the key {summary_type} insights useful for procurement teams."
    )
    return prompt

def generate_summary_from_gemini(prompt: str) -> str:
    try:
        response = model.generate_content(prompt)
        text = response.text.strip()
        if not text:
            raise Exception("Empty response from Gemini API")
        return text
    except Exception as e:
        print(f"Error with Gemini API: {e}")
        return "Summary could not be generated with Gemini."


# ---- Lambda Handler ----

def lambda_handler(event, context):
    print("Lambda handler started...")
    db = DatabaseManager()

    if not db.connect():
        return {"statusCode": 500, "body": "Failed to connect to database"}

    try:
        material_codes = event.get("material_codes", [])
        if not material_codes or not isinstance(material_codes, list):
            return {"statusCode": 400, "body": "Missing or invalid 'material_codes' list in event."}

        total_updated = 0

        for material_code in material_codes:
            print(f"\nProcessing material: {material_code}")

            fetch_query = """
                SELECT 
                    id, 
                    factors_influencing_supply, 
                    factors_influencing_demand
                FROM 
                    material_price_history
                WHERE 
                    material_code = %s
                    AND price_per_uom IS NOT NULL
                ORDER BY 
                    date DESC
                LIMIT 500;
            """
            cursor = db.execute(fetch_query, (material_code,))
            rows = cursor.fetchall()
            print(f"Fetched {len(rows)} rows for material {material_code}")

            updated_count = 0

            for row in rows:
                row_id = row["id"]
                print(f"\n--- Processing row ID: {row_id} ---")

                supply_factors = safe_load_json(row["factors_influencing_supply"])
                demand_factors = safe_load_json(row["factors_influencing_demand"])

                supply_prompt = build_prompt(supply_factors, "supply")
                demand_prompt = build_prompt(demand_factors, "demand")

                supply_summary = (
                    "No significant supply-side changes at this time."
                    if not supply_factors else generate_summary_from_gemini(supply_prompt)
                )
                demand_summary = (
                    "No significant demand-side changes at this time."
                    if not demand_factors else generate_summary_from_gemini(demand_prompt)
                )

                print(f"Supply Summary: {supply_summary}")
                print(f"Demand Summary: {demand_summary}")

                update_query = """
                    UPDATE material_price_history
                    SET supply_summary = %s, demand_summary = %s
                    WHERE id = %s
                """
                db.execute(update_query, (supply_summary, demand_summary, row_id))
                updated_count += 1

                if updated_count % 10 == 0:
                    db.commit()

            db.commit()
            print(f"Updated {updated_count} rows for material {material_code}")
            total_updated += updated_count

        return {
            "statusCode": 200,
            "body": {
                "message": f"Summaries updated for all materials.",
                "total_rows_updated": total_updated
            }
        }

    except Exception as e:
        db.rollback()
        print(f"Exception occurred: {e}")
        return {
            "statusCode": 500,
            "body": f"Error during execution: {str(e)}"
        }
    finally:
        db.disconnect()
