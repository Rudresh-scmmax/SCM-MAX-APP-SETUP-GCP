from datetime import datetime
import os
import json
import re
from langchain_google_genai import ChatGoogleGenerativeAI
import psycopg2
from psycopg2.extras import RealDictCursor
from pydantic import BaseModel, validator
from typing import Optional
from datetime import datetime

class PriceEvent(BaseModel):
    date: datetime
    price: float
    price_type: Optional[str]
    unit: Optional[str]
    material: str
    region: str
    capacity_utilization: Optional[float]
    demand_outlook: Optional[str]
    supply_disruption: Optional[str]
    business_cycle: Optional[str]


    @validator("price", pre=True)
    def parse_price(cls, v):
        if isinstance(v, (int, float)):
            return v
        if isinstance(v, str) and "-" in v:
            try:
                parts = [float(p.strip()) for p in v.split("-")]
                return sum(parts) / len(parts)
            except Exception:
                raise ValueError(f"Invalid price range format: {v}")
        try:
            return float(v)
        except Exception:
            raise ValueError(f"Invalid price format: {v}")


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
            )
            self.cursor = self.conn.cursor(cursor_factory=RealDictCursor)
            print("Database connection established")
        except psycopg2.OperationalError as e:
            print(f"Database connection error: {str(e)}")
            return False
        except Exception as e:
            print(f"Unexpected database error: {str(e)}")
            return False
        return True

    def disconnect(self):
        if self.cursor:
            self.cursor.close()
        if self.conn:
            self.conn.close()
            print("Database connection closed")

    def execute_query(self, query: str, params: tuple = None) -> list:
        try:
            self.connect()
            self.cursor.execute(query, params or ())
            results = self.cursor.fetchall()
            return results
        except Exception as e:
            print(f"[ERROR] Failed to execute query: {e}")
            return []
        finally:
            self.disconnect()

    def is_duplicate_article(self, articles: list, title: str) -> bool:
        """Check if an article with the same title already exists in the list."""
        return any(article.get("title", "").lower() == title.lower() for article in articles)

    # def update_news_highlight(self, insight, material, region):
    #     print(f"[DEBUG] Updating news highlight {insight}")

    #     try:
    #         self.connect()
            
    #         start_of_month = get_start_of_month(insight["published_date"])
    #         if not start_of_month:
    #             print(f"[WARN] Invalid published_date: {insight['published_date']}")
    #             return None

    #         date_month = start_of_month.strftime("%Y-%m-%d")


            
    #         new_highlight = {
    #             "title": insight["title"],
    #             "news_url": insight["url"],
    #             "published_date": insight["published_date"],
    #             "source": "Report",
    #             "tags": insight.get("tags", [])  # Tags stored per news item
    #         }

    #         # Get material code
    #         self.cursor.execute("""
    #             SELECT material_code 
    #             FROM master_materials 
    #             WHERE material_description = %s
    #         """, (material,))

    #         material_result = self.cursor.fetchone()
    #         if not material_result:
    #             print(f"[ERROR] No material_code found for material: {material}")
    #             return

    #         material_code = material_result["material_code"]
    #         print(f"[DEBUG] Fetched material_code: {material_code}")

    #         # Get existing records
    #         self.cursor.execute("""
    #             SELECT news_highlight, factors_influencing_supply, factors_influencing_demand
    #             FROM material_price_history
    #             WHERE date_month = %s
    #             AND region = %s AND material_code = %s
    #             LIMIT 1
    #         """, (date_month, region, material_code))

    #         result = self.cursor.fetchone()
    #         if result is None:
    #             print(f"[INFO] No record found for {date_month}")
    #             return

    #         # Parse and update news highlights
    #         raw_highlight = result["news_highlight"]
    #         print(f"[DEBUG] Raw highlight: {raw_highlight}")
    #         try:
    #             if isinstance(raw_highlight, str) and raw_highlight.strip():
    #                 current_highlights = json.loads(raw_highlight)
    #             elif isinstance(raw_highlight, list):
    #                 current_highlights = raw_highlight
    #             else:
    #                 current_highlights = []
    #             print(f"[DEBUG] Parsed highlights: {current_highlights}")
    #         except Exception as e:
    #             print(f"[ERROR] Failed to parse highlights: {e}")
    #             current_highlights = []

    #         # Check for duplicate before adding
    #         if not self.is_duplicate_article(current_highlights, new_highlight["title"]):
    #             current_highlights.append(new_highlight)
    #             print(f"[DEBUG] Added new highlight: {new_highlight['title']}")
    #         else:
    #             print(f"[INFO] Duplicate article found, skipping: {new_highlight['title']}")

    #         print(f"[DEBUG] Current highlights After Append: {current_highlights}")

    #         def parse_factors(raw_factors, label):
    #             try:
    #                 if isinstance(raw_factors, str) and raw_factors.strip():
    #                     return json.loads(raw_factors)
    #                 elif isinstance(raw_factors, list):
    #                     return raw_factors
    #                 else:
    #                     return []
    #             except Exception as e:
    #                 print(f"[ERROR] Failed to parse {label}: {e}")
    #                 return []

    #         # Parse and update supply/demand factors
    #         supply_factors = parse_factors(result["factors_influencing_supply"], "factors_influencing_supply")
    #         demand_factors = parse_factors(result["factors_influencing_demand"], "factors_influencing_demand")

    #         # Update factors based on impact type
    #         if insight["type_of_impact"] == "supply":
    #             if not self.is_duplicate_article(supply_factors, new_highlight["title"]):
    #                 supply_factors.append(new_highlight)
    #                 print(f"[DEBUG] Added to supply factors: {new_highlight['title']}")
    #             else:
    #                 print(f"[INFO] Duplicate supply factor found, skipping: {new_highlight['title']}")
    #         elif insight["type_of_impact"] == "demand":
    #             if not self.is_duplicate_article(demand_factors, new_highlight["title"]):
    #                 demand_factors.append(new_highlight)
    #                 print(f"[DEBUG] Added to demand factors: {new_highlight['title']}")
    #             else:
    #                 print(f"[INFO] Duplicate demand factor found, skipping: {new_highlight['title']}")

    #         # Update database
    #         self.cursor.execute("""
    #             UPDATE material_price_history
    #             SET news_highlight = %s,
    #                 news_insights_obj = %s,
    #                 factors_influencing_supply = %s,
    #                 factors_influencing_demand = %s
    #             WHERE date_month = %s
    #             AND material_code = %s
    #         """, (
    #             json.dumps(current_highlights),
    #             json.dumps(insight),
    #             json.dumps(supply_factors),
    #             json.dumps(demand_factors),
    #             date_month,
    #             material_code
    #         ))
    #         self.conn.commit()
    #         print(f"[SUCCESS] Updated highlights and influencing factors for {date_month}")

    #     except Exception as e:
    #         print(f"[FATAL ERROR] Exception occurred: {str(e)}")
    #         raise
    #     finally:
    #         self.disconnect()

    def update_news_highlight(self, insight, material, region):
        print(f"[DEBUG] Updating news highlight {insight}")

        try:
            self.connect()

            # --- Get start of month key ---
            start_of_month = get_start_of_month(insight["published_date"])
            if not start_of_month:
                print(f"[WARN] Invalid published_date: {insight['published_date']}")
                return None

            date_month = start_of_month.strftime("%Y-%m-%d")

            # --- Build new highlight object ---
            new_highlight = {
                "title": insight["title"],
                "news_url": insight["url"],
                "published_date": insight["published_date"],
                "source": "Report",
                "tags": insight.get("tags", [])  # tags stored per news item
            }

            # --- Get material_code ---
            self.cursor.execute("""
                SELECT material_code 
                FROM master_materials 
                WHERE material_description = %s
            """, (material,))
            material_result = self.cursor.fetchone()
            if not material_result:
                print(f"[ERROR] No material_code found for material: {material}")
                return

            material_code = material_result["material_code"]
            print(f"[DEBUG] Fetched material_code: {material_code}")

            # --- Check if record exists ---
            self.cursor.execute("""
                SELECT news_highlight, factors_influencing_supply, factors_influencing_demand
                FROM material_price_history
                WHERE date_month = %s AND region = %s AND material_code = %s
                LIMIT 1
            """, (date_month, region, material_code))
            result = self.cursor.fetchone()

            # --- Helper to parse JSON fields safely ---
            def parse_field(raw, label):
                try:
                    if isinstance(raw, str) and raw.strip():
                        return json.loads(raw)
                    elif isinstance(raw, list):
                        return raw
                    else:
                        return []
                except Exception as e:
                    print(f"[ERROR] Failed to parse {label}: {e}")
                    return []

            if result is None:
                # -------------------------------------------
                # INSERT new record (no existing row found)
                # -------------------------------------------
                print(f"[INFO] No record exists, inserting new entry for {date_month}")

                current_highlights = [new_highlight]
                supply_factors = []
                demand_factors = []

                if insight["type_of_impact"] == "supply":
                    supply_factors.append(new_highlight)
                elif insight["type_of_impact"] == "demand":
                    demand_factors.append(new_highlight)

                self.cursor.execute("""
                    INSERT INTO material_price_history (
                        date_month, region, material_code, 
                        news_highlight, news_insights_obj, 
                        factors_influencing_supply, factors_influencing_demand
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s)
                """, (
                    date_month,
                    region,
                    material_code,
                    json.dumps(current_highlights),
                    json.dumps(insight),
                    json.dumps(supply_factors),
                    json.dumps(demand_factors)
                ))
                self.conn.commit()
                print(f"[SUCCESS] Inserted new record with news highlight for {date_month}")
                return

            # -------------------------------------------
            # UPDATE existing record
            # -------------------------------------------
            current_highlights = parse_field(result["news_highlight"], "news_highlight")
            supply_factors = parse_field(result["factors_influencing_supply"], "supply_factors")
            demand_factors = parse_field(result["factors_influencing_demand"], "demand_factors")

            # Add highlight if not duplicate
            if not self.is_duplicate_article(current_highlights, new_highlight["title"]):
                current_highlights.append(new_highlight)
                print(f"[DEBUG] Added new highlight: {new_highlight['title']}")
            else:
                print(f"[INFO] Duplicate article, skipping: {new_highlight['title']}")

            # Add supply/demand factors based on impact
            if insight["type_of_impact"] == "supply":
                if not self.is_duplicate_article(supply_factors, new_highlight["title"]):
                    supply_factors.append(new_highlight)
                    print(f"[DEBUG] Added to supply factors: {new_highlight['title']}")
            elif insight["type_of_impact"] == "demand":
                if not self.is_duplicate_article(demand_factors, new_highlight["title"]):
                    demand_factors.append(new_highlight)
                    print(f"[DEBUG] Added to demand factors: {new_highlight['title']}")

            # --- Update DB with merged values ---
            self.cursor.execute("""
                UPDATE material_price_history
                SET news_highlight = %s,
                    news_insights_obj = %s,
                    factors_influencing_supply = %s,
                    factors_influencing_demand = %s
                WHERE date_month = %s AND material_code = %s AND region = %s
            """, (
                json.dumps(current_highlights),
                json.dumps(insight),
                json.dumps(supply_factors),
                json.dumps(demand_factors),
                date_month,
                material_code,
                region
            ))
            self.conn.commit()
            print(f"[SUCCESS] Updated highlights for {date_month}")

        except Exception as e:
            print(f"[FATAL ERROR] Exception in update_news_highlight: {str(e)}")
            raise
        finally:
            self.disconnect()

    
    def upsert_supply_outlook(self, supply_outlook, material, region, report_url, published_date):
        """
        Insert or update the supply outlook for a material/region/date_month.
        supply_outlook: dict with keys 'supply_trend', 'key_factors', 'short_term_outlook', 'long_term_outlook'
        """
        try:
            self.connect()
            if not supply_outlook or not material or not region:
                print("[WARN] Missing required fields for supply outlook upsert")
                return None

            # Prepare the reason object for factors_influencing_supply
            reasons = [{
                "title": supply_outlook.get("short_term_outlook", "Supply outlook"),
                "news_url": report_url
            }]
            print(f"[DEBUG] published_date: {published_date}")
            start_of_month = get_start_of_month(published_date)
            if not start_of_month:
                print(f"[WARN] Invalid published_date: {published_date}")
                return None

            date_month = start_of_month.strftime("%Y-%m-%d")


            # Get material_code
            self.cursor.execute(
                "SELECT material_code FROM master_materials WHERE material_description = %s",
                (material,)
            )
            mat_result = self.cursor.fetchone()
            if not mat_result:
                print(f"[WARN] Material not found: {material}")
                return None
            material_code = mat_result["material_code"]

            self.cursor.execute("""
                UPDATE material_price_history
                SET factors_influencing_supply = 
                    CASE 
                        WHEN factors_influencing_supply IS NULL THEN %s
                        ELSE factors_influencing_supply || %s
                    END
                WHERE material_code = %s
                AND region = %s
                AND date_month = %s
            """, (
                json.dumps(reasons),
                json.dumps(reasons),
                material_code,
                region,
                date_month
            ))

            self.conn.commit()
            print(f"[SUCCESS] Upserted supply outlook for {material}, {region}, {date_month}")
            return True
        except Exception as e:
            print(f"[ERROR] Failed to upsert supply outlook: {e}")
            self.conn.rollback()
            return None
        finally:
            self.disconnect()


    def upsert_demand_outlook(self, demand_outlook, material, region, report_url, published_date):
        """
        Insert or update the demand outlook for a material/region/date_month.
        demand_outlook: dict with keys 'demand_trend', 'key_factors', 'short_term_outlook', 'long_term_outlook'
        """
        try:
            self.connect()
            if not demand_outlook or not material or not region:
                print("[WARN] Missing required fields for demand outlook upsert")
                return None
            print(f"[DEBUG] published_date: {published_date}")
            start_of_month = get_start_of_month(published_date)
            if not start_of_month:
                print(f"[WARN] Invalid published_date: {published_date}")
                return None

            date_month = start_of_month.strftime("%Y-%m-%d")


            # Prepare the reason object for factors_influencing_demand
            reasons = [{
                "title": demand_outlook.get("short_term_outlook", "Demand outlook"),
                "news_url": report_url
            }]

            # Get material_code
            self.cursor.execute(
                "SELECT material_code FROM master_materials WHERE material_description = %s",
                (material,)
            )
            mat_result = self.cursor.fetchone()
            if not mat_result:
                print(f"[WARN] Material not found: {material}")
                return None
            material_code = mat_result["material_code"]

            # Update factors_influencing_demand and optionally store the outlook JSON
            self.cursor.execute("""
                UPDATE material_price_history
                SET factors_influencing_supply = 
                    CASE 
                        WHEN factors_influencing_supply IS NULL THEN %s
                        ELSE factors_influencing_supply || %s
                    END
                WHERE material_code = %s
                AND region = %s
                AND date_month = %s
            """, (
                json.dumps(reasons),
                json.dumps(reasons),
                material_code,
                region,
                date_month
            ))
            self.conn.commit()
            print(f"[SUCCESS] Upserted demand outlook for {material}, {region}, {date_month}")
            return True
        except Exception as e:
            print(f"[ERROR] Failed to upsert demand outlook: {e}")
            self.conn.rollback()
            return None
        finally:
            self.disconnect()


    def insert_shutdown_event(self, event):
        try:
            self.connect()
            print(f"[DEBUG] Inserting shutdown event: {event}")
            self.cursor.execute(
                "SELECT material_code FROM master_materials WHERE material_description = %s",
                (event['material'],)
            )
            mat_result = self.cursor.fetchone()
            material_code = mat_result['material_code'] if mat_result else None
            if not material_code:
                print(f"[ERROR] No material_code found for material: {event['material']}")
                return

            # Step 2: Check for duplicates
            self.cursor.execute("""
                SELECT 1 FROM shutdown_tracker
                WHERE date = %s AND producer = %s AND impact = %s AND material_code = %s AND region = %s
                LIMIT 1
            """, (
                event['published_date'],
                event['producer'],
                event['impact'],
                material_code,
                event['region']
            ))
            if self.cursor.fetchone():
                print(f"[INFO] Duplicate shutdown event found, skipping: {event}")
                return

            # Step 3: Insert event
            self.cursor.execute("""
                INSERT INTO shutdown_tracker (
                    material_code, date, producer, shutdown_from, shutdown_to, impact, key_takeaway, news_url, region
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            """, (
                material_code,
                event['published_date'],
                event['producer'],
                event.get('shutdown_from'),
                event.get('shutdown_to'),
                event.get('impact'),
                event.get('key_takeaway'),
                event.get('news_url'),
                event.get('region')
            ))
            self.conn.commit()
            print(f"[SUCCESS] Inserted shutdown event: {event}")

        except Exception as e:
            print(f"[ERROR] Failed to insert shutdown event: {e}")
        finally:
            self.disconnect()

    def upsert_price_per_uom(self, price_event):
        """
        Insert or update the price_per_uom field for a material/region/date_month.
        price_event: dict with keys 'date', 'price', 'material', 'region'
        """
        try:
            self.connect()
            required = ['date', 'price', 'material', 'region']
            if not all(price_event.get(k) for k in required):
                print("[WARN] Missing required fields for price_per_uom upsert")
                return None

            start_of_month = get_start_of_month(price_event['date'])
            if not start_of_month:
                print(f"[WARN] Invalid date for price event: {price_event['date']}")
                return None
            date_month = start_of_month.strftime("%Y-%m-%d")

            # Get material_code from master_materials
            self.cursor.execute(
                "SELECT material_code FROM master_materials WHERE material_description = %s",
                (price_event['material'],)
            )
            mat_result = self.cursor.fetchone()
            if not mat_result:
                print(f"[WARN] Material not found: {price_event['material']}")
                return None
            material_code = mat_result["material_code"]

            # Check if row exists
            self.cursor.execute("""
                SELECT 1 FROM material_price_history
                WHERE material_code = %s AND region = %s AND date_month = %s
            """, (material_code, price_event["region"], date_month))
            result = self.cursor.fetchone()

            rounded_price = str(round(float(price_event["price"]), 2))

            if result:
                # Update existing row
                self.cursor.execute("""
                    UPDATE material_price_history
                    SET price_per_uom = %s, source = %s
                    WHERE material_code = %s AND region = %s AND date_month = %s
                """, (
                    rounded_price,
                    "market_research_report",
                    material_code,
                    price_event["region"],
                    date_month,
                ))
                print(f"[SUCCESS] Updated price_per_uom to {price_event['price']} for {price_event['material']}, {price_event['region']}, {date_month}")
            else:
                # Insert new row
                self.cursor.execute("""
                    INSERT INTO material_price_history (material_code, date, region, date_month, price_per_uom, demand_outlook, supply_disruption, business_cycle, capacity_utilization)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                """, (
                    material_code,
                    price_event['date'],
                    price_event["region"],
                    date_month,
                    rounded_price,
                    price_event["demand_outlook"], 
                    price_event["supply_disruption"], 
                    price_event["business_cycle"], 
                    price_event["capacity_utilization"]
                ))
                print(f"[SUCCESS] Inserted price_per_uom {price_event['price']} for {price_event['material']}, {price_event['region']}, {date_month}")

            self.conn.commit()
            return True
        except Exception as e:
            print(f"[ERROR] Failed to upsert price_per_uom: {e}")
            self.conn.rollback()
            return None
        finally:
            self.disconnect()



    


# def extract_material_and_region(text):
#     """
#     Extract material and region from the given text using regex or keyword matching.
#     """
#     # Example patterns for material and region extraction
#     material_pattern = r"(Glycerine|Ethanol|carbon black|electric vehicles|any other material)"  # Add more materials as needed
#     region_pattern = r"(US|India|Europe|China|any other region)"  # Add more regions as needed

#     material_match = re.search(material_pattern, text, re.IGNORECASE)
#     region_match = re.search(region_pattern, text, re.IGNORECASE)

#     material = material_match.group(0).lower() if material_match else None
#     region = region_match.group(0).lower() if region_match else None

#     return material, region


def get_start_of_month(pub_date):
    """
    Given a date string (YYYY-MM-DD) or a datetime object, return a datetime object for the first day of that month.
    Returns None if the input is invalid.
    """
    from datetime import datetime

    if not pub_date:
        return None
    if isinstance(pub_date, str):
        try:
            pub_date = datetime.strptime(pub_date, "%Y-%m-%d")
        except Exception as e:
            print(f"[ERROR] Invalid published_date format: {pub_date} ({e})")
            return None
    try:
        return pub_date.replace(day=1)
    except Exception as e:
        print(f"[ERROR] Could not get start of month: {e}")
        return None

def extract_material_and_region(text):
    """
    Use a language model to extract the main material and region discussed in a market report.
    Returns a dict: { "material": "Ethanol", "region": "US" }
    If uncertain, returns None for missing fields.
    """
    system_msg = """
You are an intelligent assistant tasked with identifying key context from a market intelligence report.

From the following report, extract:

- "material": The specific commodity, product, or raw material the report focuses on (e.g., Ethanol, Glycerine, Carbon Black).
- "region": The geographic region that the report is centered on (e.g., US, India, Europe, China).

Only return a valid JSON object like:
{
  "material": "Ethanol",
  "region": "US"
}

If you are uncertain or cannot find either field, set its value to null.
"""

    result = invoke_gemini(system_msg, text)

    if isinstance(result, dict):
        material = result.get("material")
        region = result.get("region")

        return material, region

    return None, None



def invoke_gemini(system_msg, extracted_text):
    """
    Send the extracted text to the Gemini model and return the response.
    """
    gemini_client = ChatGoogleGenerativeAI(
        model="gemini-1.5-pro",  # Replace with the appropriate Gemini model
        google_api_key=os.environ.get("GOOGLE_API_KEY")
    )
    response = gemini_client.invoke(f"{system_msg}\n\n{extracted_text}")
    result_text = response.content.strip()
    cleaned = result_text.replace("```json", "").replace("```", "").strip()
    return json.loads(cleaned)


def news_agent(extracted_text, material, region, report_url):
    """
    Extract news related to the material and region.
    Only return real news if present — not the general report heading.
    For each news item, return a JSON object with:
    - title (summary of the news)
    - description (1-3 sentence explanation of what happened)
    - published_date (YYYY-MM-DD or best guess)
    - material
    - region
    - news_url (if missing, use the provided report_url)

    If no specific news is found, return an empty list.
    """
    system_msg = f"""
    You are a market intelligence expert extracting INDIVIDUAL news events from a report about '{material}' in the region '{region}'.

    CRITICAL: Extract EACH news event as a SEPARATE item. Do NOT combine multiple events into one news item.

    For each INDIVIDUAL news event, return a JSON object with:
    - "title": A specific, single-event headline (e.g., "Plant X shuts down" not "Market overview")
    - "description": A brief explanation (1–2 sentences) of THIS SPECIFIC event and its impact
    - "published_date": Date of the news (use YYYY-MM-DD format or best guess from the report)
    - "material": Always set to '{material}'
    - "region": Always set to '{region}'
    - "news_url": If a URL is not available in the content, use this fallback: {report_url}

    EXTRACTION RULES:
    - Each news item must be about ONE specific event
    - Do NOT combine multiple events into one item
    - Do NOT include general market commentary
    - Do NOT include section headers or summaries
    - Focus on concrete events: plant shutdowns, price changes, regulatory changes, etc.

    Examples of GOOD extraction:
    - "Plant A shuts down for maintenance" → Separate item
    - "Company B announces new facility" → Separate item
    - "New tariffs imposed on imports" → Separate item

    Examples of BAD extraction:
    - "Market overview with multiple events" → Too broad
    - "General price trends" → Too vague
    - "Industry summary" → Too general

    Respond in a pure JSON list of such objects. If no specific news events are found, return an empty list: []
    """

    news_list = invoke_gemini(system_msg, extracted_text)

    # Ensure it's a proper list
    if not isinstance(news_list, list):
        return []

    cleaned_news = []
    for item in news_list:
        # Check for meaningful news: must include title and description
        title = item.get("title", "").strip()
        description = item.get("description", "").strip()

        if not title or not description:
            continue

        item["news_url"] = item.get("news_url") or report_url
        item["material"] = material
        item["region"] = region
        cleaned_news.append(item)

    return cleaned_news



def price_outlook_agent(extracted_text, material, region):
    """
    Extract price outlook related to the material and region.
    Ensure clean and structured JSON response.
    """
    system_msg = f"""
    You are a helpful assistant analyzing the price outlook for '{material}' in the region '{region}'.

    Extract and return the following fields in a pure JSON object:
    - "price_trend": One of "increasing", "decreasing", or "stable"
    - "key_factors": A list of key drivers influencing the price (e.g., supply issues, demand growth, feedstock changes)
    - "short_term_outlook": A 1–3 sentence summary of the short-term (weeks to 1 month) price expectations
    - "long_term_outlook": A 1–3 sentence summary of the long-term (3+ months) price expectations

    Do NOT include explanations outside the JSON.
    If no price outlook is found, return: null
    """
    return invoke_gemini(system_msg, extracted_text)

def demand_outlook_agent(extracted_text, material, region):
    """
    Extract demand outlook(s) related to the material and region.
    Always return a list of JSON objects (can be empty).
    """
    system_msg = f"""
    You are a helpful assistant analyzing the demand outlook for '{material}' in the region '{region}'.

    Extract and return a JSON list of objects. Each object should have:
    - "published_date": The date the outlook applies to (YYYY-MM-DD or best guess)
    - "demand_trend": One of "increasing", "decreasing", or "stable"
    - "key_factors": A list of key drivers of demand (e.g., end-market performance, seasonality, economic shifts)
    - "short_term_outlook": A 1–3 sentence summary of the short-term (weeks to 1 month) demand trend
    - "long_term_outlook": A 1–3 sentence summary of the long-term (3+ months) demand expectations

    Do NOT include explanations outside the JSON.
    If no demand outlook is found, return an empty list: []
    """
    result = invoke_gemini(system_msg, extracted_text)
    if not result:
        return []
    if isinstance(result, dict):
        return [result]
    if isinstance(result, list):
        return [r for r in result if isinstance(r, dict)]
    return []

def supply_outlook_agent(extracted_text, material, region):
    """
    Extract supply outlook(s) related to the material and region.
    Always return a list of JSON objects (can be empty).
    """
    system_msg = f"""
    You are a helpful assistant analyzing the supply outlook for '{material}' in the region '{region}'.

    Extract and return a JSON list of objects. Each object should have:
    - "published_date": The date the outlook applies to (YYYY-MM-DD or best guess)
    - "supply_trend": One of "increasing", "decreasing", or "stable"
    - "key_factors": A list of drivers affecting supply (e.g., plant shutdowns, feedstock availability, logistics)
    - "short_term_outlook": A 1–3 sentence summary of supply availability over the next few weeks
    - "long_term_outlook": A 1–3 sentence projection over 3+ months

    Do NOT include explanations outside the JSON.
    If no supply outlook is found, return an empty list: []
    """
    result = invoke_gemini(system_msg, extracted_text)
    if not result:
        return []
    if isinstance(result, dict):
        return [result]
    if isinstance(result, list):
        return [r for r in result if isinstance(r, dict)]
    return []


def supplier_shutdowns_agent(extracted_text, material, region):
    """
    Extract supplier shutdown events related to the material and region.
    Always include material and region in each event.
    """
    system_msg = f"""
    You are a helpful assistant that extracts supplier shutdown events for the material '{material}' in the region '{region}'.
    For each event, return a JSON object with:
    - "producer": company/facility name
    - "shutdown_from": (YYYY-MM-DD or best guess)
    - "shutdown_to": (YYYY-MM-DD or null if unknown)
    - "impact": short summary of the impact
    - "key_takeaway": one-sentence summary
    - "material": always set to '{material}'
    - "region": always set to '{region}'
    Return a JSON list of such objects. If no shutdowns are found, return an empty list [].
    """
    shutdowns = invoke_gemini(system_msg, extracted_text)
    # Post-process to ensure material and region are present
    if not isinstance(shutdowns, list):
        return []
    for event in shutdowns:
        event["material"] = material
        event["region"] = region
    return shutdowns


def price_by_date_agent(extracted_text, material, region):
    """
    Extracts price data from the text, grouped by date.
    Returns a list of objects with:
    - date (YYYY-MM-DD or best guess)
    - price (number or string)
    - price_type (e.g., contract, spot, etc. if available)
    - unit (e.g., USD/US gal)
    - material
    - region
    - capacity_utilization (percentage or best guess, if available)
    - demand_outlook (summary or label, if available)
    - supply_disruption (summary or label, if available)
    - business_cycle (summary or label, if available)
    """
    system_msg = f"""
    You are a helpful assistant extracting historical and current price data for '{material}' in the region '{region}' from the following report.

    First, look for a price table in the report. If a price table is present, extract price data from it.
    If there is no price table, look for a price graph and extract price data from the graph if possible.
    If neither a price table nor a price graph is present, or if no price data can be found, return an empty list [].

    Also, extract the report's published date (look for a date like '16-May-2025' or similar near the top of the report).
    For each price found, return a JSON object with:
    - "date": The date the price applies to (YYYY-MM-DD or best guess; if only month/year, use first of month; if the price does not have a specific date, use the report's published date you extracted)
    - "price": The price value (as a number or string, e.g., "4.00-4.75")
    - "price_type": The type of price (e.g., "contract", "spot", "FOB Midwest", etc.), if available
    - "unit": The unit (e.g., "USD/US gal"), if available
    - "material": Always set to '{material}'
    - "region": Always set to '{region}'
    - "capacity_utilization": The plant or market capacity utilization percentage or best guess, if available
    - "demand_outlook": Demand outlook (e.g., "high", "medium", "low", or a short summary), if available
    - "supply_disruption": Supply disruption status (e.g., "yes", "no", or a short summary), if available
    - "business_cycle": Business cycle phase (e.g., "rise", "fall", "stable", etc.), if available

    Return a JSON list of such objects. If no prices are found, return an empty list [].
    Only include actual price data, not summaries or unrelated numbers.
    """
    price_list = invoke_gemini(system_msg, extracted_text)
    if not isinstance(price_list, list):
        return []
    for price in price_list:
        price["material"] = material
        price["region"] = region
    return price_list


def is_valid_individual_news(news_item):
    """
    Validate that a news item is truly individual and specific.
    """
    title = news_item.get('title', '').lower()
    description = news_item.get('description', '').lower()
    
    # Reject broad/vague titles
    broad_indicators = [
        'market overview', 'market summary', 'industry overview', 'general overview',
        'market trends', 'price trends', 'market analysis', 'industry analysis',
        'market report', 'summary', 'overview', 'trends', 'analysis'
    ]
    
    for indicator in broad_indicators:
        if indicator in title:
            return False
    
    # Reject if title is too short or too long
    if len(title) < 10 or len(title) > 200:
        return False
    
    # Reject if description is too vague (only if description exists)
    if description:
        vague_indicators = [
            'general', 'overall', 'broadly', 'generally', 'typically',
            'market conditions', 'industry conditions', 'economic conditions'
        ]
        
        for indicator in vague_indicators:
            if indicator in description:
                return False
    
    # Must have title (description is optional)
    if not title.strip():
        return False
    
    return True

def classify_news_item(news_item):
    """
    Use LLM to classify news based on predefined categories.
    Returns list of matching categories.
    """
    title = news_item.get('title', '')
    description = news_item.get('description', '')
    
    system_msg = f"""
    You are a market intelligence expert. Analyze this news item and classify it into the appropriate categories.

    News Title: {title}
    News Description: {description}

    Available categories (classify only if there's a clear, direct match):
    1. "Plant Closure" - Direct plant shutdowns, breakdowns, repairs, maintenance, outages, production halts, facility closures
    2. "Force Majeure" - Natural disasters, earthquakes, floods, storms, port strikes, acts of god, uncontrollable events
    3. "Taxes" - Direct tax changes, tariffs, duties, import/export taxes, customs duties
    4. "Rule Changes" - Direct regulatory changes, new regulations, policy changes, compliance requirements, legal changes

    Classification Guidelines:
    - Only classify if the news DIRECTLY relates to one or more categories
    - If the news is general market information, price updates, or doesn't clearly fit, return empty array []
    - Be conservative - it's better to return [] than force a classification
    - Multiple categories can be selected if clearly applicable

    Examples:
    - "Plant shutdown due to earthquake" → ["Force Majeure", "Plant Closure"]
    - "New tariffs imposed on steel imports" → ["Taxes"]
    - "Market prices stable this week" → []
    - "Company reports strong quarterly earnings" → []
    - "New environmental regulations announced" → ["Rule Changes"]

    Return a JSON object with two fields:
    - "categories": array of matching categories (or empty array if none match)
    - "reason": one-line explanation of why it was classified or not classified

    Example response format:
    {{"categories": ["Taxes"], "reason": "Direct mention of new tariffs on imports"}}
    {{"categories": [], "reason": "General market price update, no direct category match"}}
    """
    
    try:
        result = invoke_gemini(system_msg, f"Title: {title}\nDescription: {description}")
        
        print(f"[DEBUG] LLM raw response: {result}")
        
        # Handle the new response format with categories and reason
        if isinstance(result, dict):
            categories = result.get('categories', [])
            reason = result.get('reason', 'No reason provided')
            print(f"[DEBUG] Classification: {categories} | Reason: {reason}")
            return categories
        elif isinstance(result, list):
            # Fallback for old format
            print(f"[DEBUG] Using old format response: {result}")
            return result
        elif isinstance(result, str):
            # Try to parse if it's a string
            import json
            try:
                parsed = json.loads(result)
                if isinstance(parsed, dict):
                    categories = parsed.get('categories', [])
                    reason = parsed.get('reason', 'No reason provided')
                    print(f"[DEBUG] Classification: {categories} | Reason: {reason}")
                    return categories
                elif isinstance(parsed, list):
                    print(f"[DEBUG] Using old format response: {parsed}")
                    return parsed
                else:
                    return []
            except:
                return []
        else:
            return []
    except Exception as e:
        print(f"[ERROR] Classification failed for news '{title}': {e}")
        return []


def lambda_handler(event, context):
    """
    Lambda function to extract structured market intelligence from unstructured text using Gemini.
    """
    extracted_text_list = event.get('extractedText', [])
    report_url = event.get('report_url', '')

    plain_text = extracted_text_list
    material, region = extract_material_and_region(plain_text)

    if not material or not region:
        return {
            'statusCode': 400,
            'body': "Error: Could not identify material or region in the extracted text."
        }

    try:
        db = DatabaseManager()

        price_by_date_items = price_by_date_agent(plain_text, material, region)
        print(f"[DEBUG] Extracted price items: {price_by_date_items}")

        for raw_event in price_by_date_items:
            try:
                validated_event = PriceEvent(**raw_event)
                db.upsert_price_per_uom(validated_event.dict())
            except Exception as e:
                print(f"[WARN] Skipping invalid price entry: {raw_event} | Error: {e}")

        # News agent: only capture if news is present
        news_items = news_agent(plain_text, material, region, report_url)
        print(f"[DEBUG] Extracted news items: {len(news_items)} total items")
        
        # Validate and process each news item individually
        classified_news = []
        for i, news in enumerate(news_items):
            print(f"[DEBUG] Processing news item {i+1}/{len(news_items)}: '{news.get('title', '')}'")
            
            # Validate this is truly an individual news item
            if not is_valid_individual_news(news):
                print(f"[DEBUG] ⚠️ Skipping invalid news item: '{news.get('title', '')}' - too broad or vague")
                continue
            
            # Use LLM to classify the news item
            tags = classify_news_item(news)
            print(f"[DEBUG] LLM classification result: {tags}")
            
            # Only include news that matches our categories
            if tags:
                news["tags"] = tags
                classified_news.append(news)
                print(f"[DEBUG] ✅ News item classified and included: {news.get('title', '')} → {tags}")
                
                # Prepare the insight dict for DB update
                insight = {
                    "title": news["title"],
                    "published_date": news.get("published_date"),
                    "url": news["news_url"],
                    "type_of_impact": "news",
                    "tags": tags
                }
                db.update_news_highlight(insight, material, region)
            else:
                print(f"[DEBUG] ❌ Skipping news item '{news.get('title', '')}' - LLM found no matching categories")
        
        print(f"[DEBUG] Final result: {len(classified_news)} classified news items out of {len(news_items)} total")
        # Use classified_news instead of news_items for the response
        news_items = classified_news


        supplier_shutdowns_items = supplier_shutdowns_agent(plain_text, material, region)
        print(f"[DEBUG] Extracted supplier shutdowns: {supplier_shutdowns_items}")

        for shutdown_event in supplier_shutdowns_items:
            db.insert_shutdown_event(shutdown_event)


        supply_outlook_items = supply_outlook_agent(plain_text, material, region)
        print(f"[DEBUG] Extracted supply outlook: {supply_outlook_items}")

        for outlook in supply_outlook_items:
            db.upsert_supply_outlook(outlook, material, region, report_url, outlook.get("published_date"))

        demand_outlook_items = demand_outlook_agent(plain_text, material, region)
        print(f"[DEBUG] Extracted demand outlook: {demand_outlook_items}")

        for outlook in demand_outlook_items:
            db.upsert_demand_outlook(outlook, material, region, report_url, outlook.get("published_date"))

        # price_outlook_items = price_outlook_agent(plain_text, material, region)
        # print(f"[DEBUG] Extracted price outlook: {price_outlook_items}")



        return {
            'statusCode': 200,
            'body': {
                'news_items': news_items,
                'supplier_shutdowns': supplier_shutdowns_items,
                'price_by_date': price_by_date_items,
                'supply_outlook': supply_outlook_items,
                'demand_outlook': demand_outlook_items,
                # 'price_outlook': price_outlook_items
            }
        
        }

    except Exception as e:
        return {
            'statusCode': 500,
            'body': f"Error: {str(e)}"
        }
