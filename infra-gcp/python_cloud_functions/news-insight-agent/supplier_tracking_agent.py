import os
import re
import requests
import json
import google.generativeai as genai
from datetime import datetime, timedelta
import psycopg2
from psycopg2.extras import RealDictCursor
from dateutil.relativedelta import relativedelta


# Set your API keys
os.environ["GOOGLE_API_KEY"] = "AIzaSyCJOaGhkqZxQaWSncSuqFp7uvpfs_5iIxE"
os.environ["SERPER_API_KEY"] = "362de99dbd1b66f05282fd62aa1aa832001047a2"

genai.configure(api_key=os.environ["GOOGLE_API_KEY"])

class DatabaseManager:
    def __init__(self):
        self.conn = None
        self.cursor = None

    def connect(self):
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

    def disconnect(self):
        if self.cursor:
            self.cursor.close()
        if self.conn:
            self.conn.close()

    def insert_supplier_event(self, event):
        try:
            self.connect()
            self.cursor.execute("SELECT material_code FROM master_materials WHERE material_description = %s", (event['material'],))
            mat_result = self.cursor.fetchone()
            material_code = mat_result['material_code'] if mat_result else None
            if not material_code:
                print(f"[ERROR] No material_code found for material: {event['material']}")
                return

            self.cursor.execute("""
                SELECT 1 FROM supplier_developments
                WHERE date = %s AND supplier = %s AND development = %s AND material_code = %s AND region = %s
                LIMIT 1
            """, (event['event_date'], event['supplier'], event['development'], material_code, event['region']))
            if self.cursor.fetchone():
                print(f"[INFO] Duplicate event found, skipping: {event}")
                return

            self.cursor.execute("""
                INSERT INTO supplier_developments (date, supplier, development, news_url, material_code, region)
                VALUES (%s, %s, %s, %s, %s, %s)
            """, (event['event_date'], event['supplier'], event['development'], event['news_url'], material_code, event['region']))
            self.conn.commit()
            print(f"[SUCCESS] Inserted supplier event: {event}")
        except Exception as e:
            print(f"[ERROR] Failed to insert supplier event: {e}")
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
                parse_relative_date(event['date']),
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
                parse_relative_date(event['date']),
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



def parse_relative_date(relative_str):
    now = datetime.now()
    match = re.match(r"(\d+)\s+(hour|day|week|month|year)s?\s+ago", relative_str)
    if not match:
        return None
    value, unit = int(match.group(1)), match.group(2)
    delta = {
        "hour": timedelta(hours=value),
        "day": relativedelta(days=value),
        "week": relativedelta(weeks=value),
        "month": relativedelta(months=value),
        "year": relativedelta(years=value),
    }.get(unit)
    return now - delta if delta else None


def search_supplier_news(query: str, num: int = 5):
    api_key = os.environ.get("SERPER_API_KEY")
    url = "https://google.serper.dev/news"
    headers = {
        "X-API-KEY": api_key,
        "Content-Type": "application/json"
    }
    payload = {
        "q": query,
        "num": num,
    }
    response = requests.post(url, headers=headers, json=payload)
    print(f"[INFO] Serper API response: {response.status_code} for query: {query}")
    if response.status_code != 200:
        raise Exception(f"Serper API error: {response.status_code} {response.text}")
    return response.json().get("news", [])

# def is_likely_supplier_article(article):
#     keywords = [
#         "supplier", "manufacturer", "plant", "expansion", "capacity", "investment", "agreement", "production", "facility", "technology", "vendor", "factory", "construction", "startup"
#     ]
#     text = (article.get('title', '') + ' ' + article.get('snippet', '')).lower()
#     return any(word in text for word in keywords)

def extract_supplier_event(article, material, region):
    model = genai.GenerativeModel('gemini-1.5-pro')
    prompt = f"""
You are an expert in chemical industry supplier tracking news analysis. ONLY if the article meets ALL of the following criteria:
1. Related to the specified material: "{material}"
2. Related to the specified region: "{region}"
AND it discusses a supplier development event (such as a new plant, expansion, investment, technology, or supply agreement), extract the following fields:

- event_date (in YYYY-MM-DD format, or best guess)
- supplier (real company name, never 'unknown')
- development (short summary of the key development)

Then return ONLY a valid JSON object inside a markdown code block (```json ... ```), with:

Article:
Title: {article.get('title')}
Source: {article.get('source')}
Date: {article.get('date')}
Content: {article.get('snippet')}
URL: {article.get('link')}
Material: {material}
Region: {region}
"""
    try:
        response = model.generate_content(prompt)
        raw_text = response.text.strip()

        if 'skip' in raw_text.lower():
            return None

        match = re.search(r'```json(.*?)```', raw_text, re.DOTALL)
        json_str = match.group(1).strip() if match else raw_text
        result = json.loads(json_str)

        result['news_url'] = article.get('link')
        result['material'] = material
        result['region'] = region

        return result

    except Exception as e:
        print(f"[ERROR] Failed to extract supplier event: {e}")
        return None


def extract_shutdown_event(article, material, region):
    """
    Uses Gemini to extract shutdown event details from a news article.
    Returns a dict with the required fields for shutdown_tracker, or None if not a shutdown event.
    """
    model = genai.GenerativeModel('gemini-1.5-pro')
    prompt = f"""
You are an expert in chemical industry news analysis. ONLY if the article meets ALL of the following criteria:
1. It is about a shutdown or outage at a facility or plant.
2. It is clearly related to the specified material: "{material}".
3. It is clearly related to the specified region: "{region}".

Then return ONLY a valid JSON object inside a markdown code block (```json ... ```), with the following fields:

{{
  "producer": "Company or facility name",
  "shutdown_from": "Start date in YYYY-MM-DD or best guess or null if unknown",
  "shutdown_to": "End date in YYYY-MM-DD or null if unknown",
  "impact": "Short summary of the impact",
  "key_takeaway": "One-sentence summary"
}}

If the article does not meet ALL of the above, return only: **skip**

Article:
Title: {article.get('title')}
Source: {article.get('source')}
Date: {article.get('date')}
Content: {article.get('snippet')}
URL: {article.get('link')}
Material of Interest: {material}
Target Region: {region}
"""


    try:
        # Check if the article is likely related to a shutdown
        # if not is_likely_shutdown_article(article):
        #     print(f"[INFO] Skipping unrelated article: {article.get('title')}")
        #     return None

        # Generate content using Gemini
        response = model.generate_content(prompt)
        raw_text = response.text.strip()
        print(f"[DEBUG] Shutdown event response: {raw_text}")

        if not raw_text:
            print("[ERROR] Empty response from Gemini model.")
            return None
        if 'skip' in raw_text.lower():
            return None

        # Extract JSON block from the response
        json_str = raw_text.split("```json")[1].split("```")[0].strip() if "```json" in raw_text else raw_text
        result = json.loads(json_str)

        # Add required fields for DB
        result['material'] = material  # You may need to map material name to code
        result['date'] = article.get('date')  # Fix for the correct key
        result['news_url'] = article.get('link')  # Fix for the correct key
        result['region'] = region
        return result

    except IndexError:
        print("[ERROR] Failed to extract JSON block from response.")
        return None
    except json.JSONDecodeError as e:
        print(f"[ERROR] JSON decoding failed: {e}")
        return None
    except Exception as e:
        print(f"[ERROR] Failed to extract shutdown event: {e}")
        return None

# def is_likely_shutdown_article(article):
#     """
#     Checks if the article is likely related to a shutdown event based on keywords.
#     """
#     keywords = [
#         "shutdown", "shut down", "closure", "closing", "closed",
#         "halt", "cease operations", "idling", "suspension",
#         "stop production", "plant closure", "facility shutdown",
#         "plant closing", "plant will close", "closing down", "permanent closure"
#     ]
#     text = (article.get('title', '') + ' ' + article.get('snippet', '')).lower()
#     return any(keyword in text for keyword in keywords)


def lambda_handler(event=None, context=None):
    db_manager = DatabaseManager()
    db_manager.connect()
    pairs = []
    try:
        db_manager.cursor.execute("SELECT DISTINCT material_code, region FROM material_price_history;")
        for row in db_manager.cursor.fetchall():
            db_manager.cursor.execute("SELECT material_description FROM master_materials WHERE material_code = %s", (row['material_code'],))
            mat_result = db_manager.cursor.fetchone()
            if not mat_result:
                continue
            material = mat_result['material_description']
            region = row['region']
            pairs.append((material, region))
    finally:
        db_manager.disconnect()

    all_events = []
    for material, region in pairs:
        print(f"[INFO] Fetching supplier news for {material} in {region}")
        # Use a single, broad query with ORs
        # search_query = f"{material} (supplier OR plant OR expansion OR investment OR manufacturer OR production OR facility OR technology OR vendor OR factory OR construction OR startup) {region}"
        search_query = (
    f"{material} "
    "(supplier OR plant OR expansion OR investment OR manufacturer OR production OR facility "
    "OR technology OR vendor OR factory OR construction OR startup "
    "OR shutdown OR closure OR halt OR 'stop production' OR idling OR suspension OR 'cease operations') "
    f"{region}"
)

        articles = search_supplier_news(search_query, num=25)
        for article in articles:
            # if not is_likely_supplier_article(article):
            #     continue
            event = extract_supplier_event(article, material, region)
            if event and event.get('event_date') and event.get('supplier') and event.get('development'):
                db_manager.insert_supplier_event(event)
                print(f"[SUPPLIER EVENT] {json.dumps(event, ensure_ascii=False)}")
                all_events.append(event)
            shutdown_event = extract_shutdown_event(article, material, region)
            if shutdown_event:
                db_manager.insert_shutdown_event(shutdown_event)
            else:
                print(f"[WARN] Skipping article due to incomplete or irrelevant extraction: {article.get('title')}")
    print(f"[INFO] Supplier tracking complete. Total valid events found: {len(all_events)}")

# if __name__ == "__main__":
#     lambda_handler()



#     article = {
#     "title": "EXCLUSIVE: Phenix City carbon black plant to shut down at end of the month due to lack of permit",
#     "link": "https://www.wrbl.com/news/exclusive-phenix-city-carbon-black-plant-to-shut-down-at-end-of-the-month-due-to-lack-of-permit/",
#     "snippet": "PHENIX CITY, Ala. (WRBL) — A Phenix City carbon black manufacturing plant will be closing at the end of the month, according to a document...",
#     "date": "28 months ago",
#     "source": "WRBL",
#     "imageUrl": "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSVHT9H8xwRSKVP7OT7h-HX53qcllti-O8Ou3ISg2QtbKUtEV4nzH3S6btTog&s",
#     "position": 3
# }

#     result = extract_shutdown_event(article, "Carbon black", "US")

#     print(result)
