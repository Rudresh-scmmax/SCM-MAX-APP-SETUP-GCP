import re
import os
from datetime import datetime, timedelta
from dateutil.relativedelta import relativedelta
import requests
import json
import pandas as pd
from typing import List, Dict, Any
import google.generativeai as genai
from datetime import datetime
from dateutil.parser import parse
import psycopg2
from psycopg2.extras import RealDictCursor

# Set your API keys here
os.environ["GOOGLE_API_KEY"] = "AIzaSyCJOaGhkqZxQaWSncSuqFp7uvpfs_5iIxE"
os.environ["SERPER_API_KEY"] = "362de99dbd1b66f05282fd62aa1aa832001047a2"

# Configure Gemini
genai.configure(api_key=os.environ["GOOGLE_API_KEY"])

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

    def update_news_highlight(self, insight, material, region):
        try:
            self.connect()
            
            # Parse and validate date
            parsed_date = parse_relative_date(insight["published_date"])
            if not parsed_date:
                print(f"[ERROR] Invalid date format: {insight['published_date']}")
                return
                
            start_of_month = parsed_date.replace(day=1)
            date_month = start_of_month.strftime("%Y-%m-%d")
            new_highlight = {
                "title": insight["title"],
                "news_url": insight["url"]
            }

            # Get material code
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

            # Get existing records
            self.cursor.execute("""
                SELECT news_highlight, factors_influencing_supply, factors_influencing_demand
                FROM material_price_history
                WHERE date_month = %s
                AND region = %s AND material_code = %s
                LIMIT 1
            """, (date_month, region, material_code))

            result = self.cursor.fetchone()
            if result is None:
                print(f"[INFO] No record found for {date_month}")
                return

            # Parse and update news highlights
            raw_highlight = result["news_highlight"]
            print(f"[DEBUG] Raw highlight: {raw_highlight}")
            try:
                if isinstance(raw_highlight, str) and raw_highlight.strip():
                    current_highlights = json.loads(raw_highlight)
                elif isinstance(raw_highlight, list):
                    current_highlights = raw_highlight
                else:
                    current_highlights = []
                print(f"[DEBUG] Parsed highlights: {current_highlights}")
            except Exception as e:
                print(f"[ERROR] Failed to parse highlights: {e}")
                current_highlights = []

            # Check for duplicate before adding
            if not self.is_duplicate_article(current_highlights, new_highlight["title"]):
                current_highlights.append(new_highlight)
                print(f"[DEBUG] Added new highlight: {new_highlight['title']}")
            else:
                print(f"[INFO] Duplicate article found, skipping: {new_highlight['title']}")

            print(f"[DEBUG] Current highlights After Append: {current_highlights}")

            def parse_factors(raw_factors, label):
                try:
                    if isinstance(raw_factors, str) and raw_factors.strip():
                        return json.loads(raw_factors)
                    elif isinstance(raw_factors, list):
                        return raw_factors
                    else:
                        return []
                except Exception as e:
                    print(f"[ERROR] Failed to parse {label}: {e}")
                    return []

            # Parse and update supply/demand factors
            supply_factors = parse_factors(result["factors_influencing_supply"], "factors_influencing_supply")
            demand_factors = parse_factors(result["factors_influencing_demand"], "factors_influencing_demand")

            # Update factors based on impact type
            if insight["type_of_impact"] == "supply":
                if not self.is_duplicate_article(supply_factors, new_highlight["title"]):
                    supply_factors.append(new_highlight)
                    print(f"[DEBUG] Added to supply factors: {new_highlight['title']}")
                else:
                    print(f"[INFO] Duplicate supply factor found, skipping: {new_highlight['title']}")
            elif insight["type_of_impact"] == "demand":
                if not self.is_duplicate_article(demand_factors, new_highlight["title"]):
                    demand_factors.append(new_highlight)
                    print(f"[DEBUG] Added to demand factors: {new_highlight['title']}")
                else:
                    print(f"[INFO] Duplicate demand factor found, skipping: {new_highlight['title']}")

            # Update database
            self.cursor.execute("""
                UPDATE material_price_history
                SET news_highlight = %s,
                    news_insights_obj = %s,
                    factors_influencing_supply = %s,
                    factors_influencing_demand = %s
                WHERE date_month = %s
                AND material_code = %s
            """, (
                json.dumps(current_highlights),
                json.dumps(insight),
                json.dumps(supply_factors),
                json.dumps(demand_factors),
                date_month,
                material_code
            ))
            self.conn.commit()
            print(f"[SUCCESS] Updated highlights and influencing factors for {date_month}")

        except Exception as e:
            print(f"[FATAL ERROR] Exception occurred: {str(e)}")
            raise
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



def search_news(query: str, num: int = 10) -> List[Dict[str, Any]]:
    """Fetch news articles from Serper API for a given query."""
    api_key = os.environ.get("SERPER_API_KEY")
    if not api_key:
        raise ValueError("Missing SERPER_API_KEY in environment.")

    url = "https://google.serper.dev/news"
    headers = {
        "X-API-KEY": api_key,
        "Content-Type": "application/json"
    }
    payload = {
        "q": query,
        "num": num,
        "tbs": "qdr:m"
    }

    response = requests.post(url, headers=headers, json=payload)
    if response.status_code != 200:
        raise Exception(f"Serper API error: {response.status_code} {response.text}")

    return [
        {
            "title": r.get("title"),
            "source": r.get("source", "unknown"),
            "published_date": r.get("date"),
            "content": r.get("snippet"),
            "url": r.get("link"),
        }
        for r in response.json().get("news", [])
    ]

def evaluate_article(article: Dict[str, Any], material: str, region: str) -> Dict[str, Any]:
    """Evaluates chemical news using Gemini."""
    model = genai.GenerativeModel('gemini-1.5-pro')

    required_keys = ["title", "content", "source", "published_date", "url"]
    if any(k not in article for k in required_keys):
        raise ValueError("Missing required article keys.")

    prompt = f"""
You are a senior chemical market analyst with cross-disciplinary expertise in commodity feedstocks, logistics, and policy risks affecting chemical markets. 
Your job is to scan the news for developments that may influence raw material pricing or availability in specific regions or countries.
You specialize in industrial chemicals such as glycerine, methanol, acetic acid, and lithium, and understand how upstream inputs like palm oil and natural gas shape their cost structures.
You prioritize articles from trusted sources like Reuters, Bloomberg, Financial Times, Chemical Engineering, and Chemanalyst.

As a specialized evaluator, you are trained to assess chemical market news based on its potential impact on material pricing and availability.
You classify each article according to the type of market force it reflects—supply, demand, regulatory, or other—and determine its likely impact level (high, medium, or low).
You distinguish between factual and opinion-based reporting.

Evaluate the following article for pricing impact on {material} in {region}:

Article:
Title: {article['title']}
Source: {article['source']}
Date: {article['published_date']}
Content: {article['content']}

Return JSON only:
- impact: "high", "medium", or "low"
- type_of_impact: "supply", "demand", "regulatory", or "other"
- article_type: "factual" or "opinion"
- why_it_matters: short explanation
"""

    try:
        response = model.generate_content(prompt)
        raw_text = response.text.strip()
        json_str = raw_text.split("```json")[1].split("```")[0].strip() if "```json" in raw_text else raw_text
        result = json.loads(json_str)

        source = article["source"].lower()
        content = article["content"].lower()
        title = article["title"].lower()

        high_trust = ["reuters", "bloomberg", "wsj", "nytimes", "bbc", "chemanalyst", "chemical engineering"]
        med_trust = ["business insider", "openpr", "resourcewise"]

        base = 0.9 if source in high_trust else 0.7 if source in med_trust else 0.5
        boosts = (
            0.05 if len(content) > 500 else 0,
            0.05 if any(w in content for w in ["said", "report", "study"]) else 0,
            -0.1 if "opinion" in title else 0,
            -0.05 if any(w in content for w in ["may", "could", "might", "rumor"]) else 0,
        )
        reliability_score = round(min(max(base + sum(boosts), 0.0), 1.0), 2)

        reasoning = []
        if base == 0.9: reasoning.append("Trusted source")
        elif base == 0.7: reasoning.append("Moderately trusted source")
        else: reasoning.append("Low trust or unknown source")
        if boosts[0]: reasoning.append("Substantial content")
        if boosts[1]: reasoning.append("Includes data or quotes")
        if boosts[2]: reasoning.append("Opinion in title")
        if boosts[3]: reasoning.append("Hedging language")

        result.update({
            "reliability_score": reliability_score,
            "reliability_reasoning": "; ".join(reasoning),
            "title": article["title"],
            "url": article["url"],
            "published_date": article["published_date"],
            "source": article["source"],
            "snippet": article["content"]
        })
        return result

    except Exception as e:
        return {
            "impact": "unknown",
            "type_of_impact": "unknown",
            "article_type": "unknown",
            "reliability_score": 0.0,
            "reliability_reasoning": f"Error during evaluation: {e}",
            "why_it_matters": f"Error: {e}",
            "title": article.get("title", "N/A"),
            "url": article.get("url", "N/A"),
            "published_date": article.get("published_date", "N/A"),
            "source": article.get("source", "N/A"),
            "snippet": article.get("content", "N/A")
        }

def analyze_chemical_market(material: str, region: str):
    """Analyze chemical market news for a specific material and region."""

    db_manager = DatabaseManager()
    
    print(f"1. Searching for news on {material} in {region}...")
    search_query = f"{material} market {region}"
    articles = search_news(search_query, num=5)
    
    print(f"2. Found {len(articles)} articles. Evaluating each article...")
    evaluated_articles = []
    
    for idx, article in enumerate(articles):
        print(f"Evaluating article {article}")
        evaluation = evaluate_article(article, material, region)
        evaluated_articles.append(evaluation)
        shutdown_event = extract_shutdown_event(article, material, region)
        if shutdown_event:
            db_manager.insert_shutdown_event(shutdown_event)
        else:
            print(f"[WARN] Skipping article due to incomplete or shutdown_event extraction: {article.get('title')}")
    
    print("3. Evaluation complete.")
    
    # Create a summary using Gemini
    model = genai.GenerativeModel('gemini-1.5-pro')
    
    # Convert evaluated articles to a string for Gemini
    articles_text = ""
    for idx, art in enumerate(evaluated_articles):
        articles_text += f"""
Article {idx+1}:
Title: {art['title']}
Source: {art['source']}
Date: {art['published_date']}
Impact: {art['impact']} ({art['type_of_impact']})
Reliability: {art['reliability_score']}
Why it matters: {art['why_it_matters']}

"""
    
    summary_prompt = f"""
You are a chemical market expert. Based on these evaluated articles about {material} in {region}, 
provide a brief market outlook summary. Focus on supply, demand, and pricing implications.

{articles_text}

Provide a 3-5 sentence summary of the market outlook for {material} in {region}.
"""
    
    summary_response = model.generate_content(summary_prompt)
    market_summary = summary_response.text
    
    return {
        "articles": evaluated_articles,
        "summary": market_summary
    }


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
Date: {article.get('published_date')}
Content: {article.get('content')}
URL: {article.get('url')}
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

def lambda_handler(event=None, context=None) -> list:
    """AWS Lambda handler function"""
    db_manager = DatabaseManager()
    
    # Step 1: Fetch distinct material_code and region pairs
    query = "SELECT DISTINCT material_code, region FROM material_price_history;"
    material_region_pairs = db_manager.execute_query(query)

    if not material_region_pairs:
        print("No material and region pairs found.")
        return []

    all_evaluated_articles = []

    # Step 2: Loop over each pair and run the pipeline
    for pair in material_region_pairs:
        material_code = pair['material_code']
        region = pair['region']

        # Fetch material description
        material_query = """
            SELECT material_description 
            FROM master_materials 
            WHERE material_code = %s
        """
        material_result = db_manager.execute_query(material_query, (material_code,))

        if not material_result:
            print(f"[ERROR] No material description found for material_code: {material_code}")
            continue

        material = material_result[0]["material_description"]
        print(f"[DEBUG] Fetched material description: {material} for material_code: {material_code}")

        print(f"Running pipeline for Material: {material}, Region: {region}")
        
        try:
            # Run the analysis
            results = analyze_chemical_market(material, region)
            
            # Update database with each article
            for article in results["articles"]:
                db_manager.update_news_highlight(article, material, region)
                print(f"Successfully updated article: {article}")
            
            all_evaluated_articles.extend(results["articles"])
            
            # Print summary
            print("\nMarket Summary:")
            print(results["summary"])

        except Exception as e:
            print(f"Failed to run pipeline for Material: {material}, Region: {region}. Error: {e}")
            continue

    return all_evaluated_articles

if __name__ == "__main__":
    lambda_handler()