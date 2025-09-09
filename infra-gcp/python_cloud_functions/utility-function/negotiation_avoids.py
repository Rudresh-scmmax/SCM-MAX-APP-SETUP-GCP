import os
import json
import psycopg2
from psycopg2.extras import RealDictCursor
from datetime import datetime
from langchain_google_genai import ChatGoogleGenerativeAI
import porters_analysis

# ---- CONFIGURATION ----
DB_CONFIG = {
    "host": os.getenv("DB_HOST", "my-postgres-db.cqv8cisuuyq1.us-east-1.rds.amazonaws.com"),
    "database": os.getenv("DB_NAME", "myapp"),
    "user": os.getenv("DB_USER", "adminuser"),
    "password": os.getenv("DB_PASSWORD", "*****"),  # use env var or secret
    "port": os.getenv("DB_PORT", "5432")
}

GEMINI_API_KEY = "AIzaSyCJOaGhkqZxQaWSncSuqFp7uvpfs_5iIxE"


def get_db_connection():
    try:
        return psycopg2.connect(**DB_CONFIG)
    except Exception as e:
        raise Exception(f"Error connecting to database: {e}")


def get_material_name(material_code: str) -> str:
    """Fetch material description from master_materials"""
    conn = get_db_connection()
    try:
        cur = conn.cursor()
        cur.execute("""
            SELECT material_description
            FROM master_materials
            WHERE material_code = %s
            LIMIT 1
        """, (material_code,))
        row = cur.fetchone()
        return row[0] if row else ""
    finally:
        conn.close()


def get_latest_news(material_code: str) -> str:
    """Fetch latest market news insights for material"""
    conn = get_db_connection()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute("""
            SELECT news_insights_obj
            FROM material_price_history
            WHERE material_code = %s
            ORDER BY date_month DESC
            LIMIT 1
        """, (material_code,))
        row = cur.fetchone()
        if row and row.get("news_insights_obj"):
            # Keep it short in case the JSON is large
            return json.dumps(row["news_insights_obj"], ensure_ascii=False)[:1000]
        return ""
    finally:
        conn.close()


def get_porters_analysis(material_code: str) -> dict:
    """Get Porter's Five Forces analysis for the material"""
    try:
        if not material_code:
            return {"success": False, "error": "No material code provided"}
        
        result = porters_analysis.generate_porters_analysis(material_code)
        return result
    except Exception as e:
        return {"success": False, "error": f"Porter's analysis failed: {str(e)}"}


def build_strategy_prompt(material_name: str, vendor: str, date: str, signals: dict, news_text: str, porters_context: str = "") -> str:
    prompt = f"""
Context:
Material: {material_name}
Vendor: {vendor}
Date: {date}
Objective: {signals.get('objective', '')}
Market Info: {signals.get('market_info', '')}
Urgency/Inventory Hint: {signals.get('inventory_hint', '')}
Latest Market News: {news_text}

Levers as Questions:
- Can we negotiate shorter payment terms than standard PT 90 days?
- Is the supplier willing to commit to 250 MT volume?
- Can bulk packaging be maintained as standard?
- Is earliest shipment possible as per buyer requirement?
- Will the supplier commit to 100% share if L1?
- Is an annual contract realistic given a dynamic market?
- Will the supplier acknowledge and resolve past issues before contract renewal?
- How long can the supplier keep the offer valid before revision?
"""

    if porters_context:
        prompt += f"""

Competitive Landscape:
{porters_context}

Use this competitive analysis to provide more strategic negotiation advice.
"""

    prompt += """
You are a procurement negotiation advisor.
Based on the following context, provide negotiation advice in valid JSON format.

IMPORTANT: Respond ONLY with valid JSON. No additional text or explanations.

Required JSON structure:
{
    "buyerAvoid": [
        "thing 1 the buyer should avoid",
        "thing 2 the buyer should avoid",
        "thing 3 the buyer should avoid"
    ],
    "supplierAvoid": [
        "thing 1 the supplier will try to avoid",
        "thing 2 the supplier will try to avoid", 
        "thing 3 the supplier will try to avoid"
    ]
}

Rules:
- Provide 3-5 short bullet points for each category
- Use short sentence fragments only
- Tailor advice to the specific material, vendor, and market context
- MUST reference specific levers from the 'Levers as Questions' section above (PT 90 days, 250 MT volume, packaging, shipment timing, share commitments, annual contracts, past issues, offer validity)
- Factor in the competitive landscape if available
- Ensure the response is valid JSON
"""
    return prompt.strip()


def build_market_update_prompt(material_name: str, vendor: str, date: str, signals: dict, news_text: str) -> str:
    return f"""
You are a procurement advisor specializing in market intelligence.
Based on the following context, provide a JSON array of specific, focused questions a buyer should ask vendors or track regarding the market situation for this material.

IMPORTANT: Respond ONLY with valid JSON in the provided format. No additional text or explanations.

Required JSON structure:
{{
    "questionsToAsk": [
        "question 1",
        "question 2",
        "question 3"
    ]
}}

Rules:
- Provide 3-5 key questions relevant to the current market context
- Use only short sentence fragments
- Tailor questions to the specific material, vendor, and market context
- Ensure the response is valid JSON

Context:
Material: {material_name}
Vendor: {vendor}
Date: {date}
Objective: {signals.get('objective', '')}
Market Info: {signals.get('market_info', '')}
Urgency/Inventory Hint: {signals.get('inventory_hint', '')}
Latest Market News: {news_text}

Respond with JSON only:
""".strip()



def call_gemini(prompt: str) -> dict:
    client = ChatGoogleGenerativeAI(
        model="gemini-1.5-pro",
        google_api_key=GEMINI_API_KEY
    )
    resp = client.invoke(prompt)
    text = resp.text() if callable(resp.text) else resp.text

    # Debug: Log the response
    print(f"Gemini response: {text}")
    print(f"Response length: {len(text) if text else 0}")

    if not text or text.strip() == "":
        raise Exception("Empty response from Gemini API")

    cleaned_text = text.strip()
    if cleaned_text.startswith("```json"):
        cleaned_text = cleaned_text[7:]
    if cleaned_text.startswith("```"):
        cleaned_text = cleaned_text[3:]
    if cleaned_text.endswith("```"):
        cleaned_text = cleaned_text[:-3]

    cleaned_text = cleaned_text.strip()
    print(f"Cleaned response: {cleaned_text}")

    try:
        return json.loads(cleaned_text)
    except json.JSONDecodeError as e:
        raise Exception(f"Invalid JSON response from Gemini: {cleaned_text[:200]}... Error: {e}")


def generate_avoids(event: dict) -> dict:
    vendor = event.get("vendor")
    date = event.get("date")
    material_code = event.get("material_code", "")
    signals = event.get("signals", {})

    if not vendor or not date:
        return {"success": False, "error": "Missing vendor or date"}

    material_name = get_material_name(material_code) if material_code else ""
    news_text = get_latest_news(material_code) if material_code else ""
    
    # Get Porter's analysis if material_code is provided
    porters_context = ""
    if material_code:
        print(f"[DEBUG] Attempting Porter's analysis for material_code: {material_code}")
        porters_result = get_porters_analysis(material_code)
        print(f"[DEBUG] Porter's analysis result: {porters_result}")
        
        if porters_result.get("success"):
            analysis = porters_result.get("porters_analysis", {})
            print(f"[DEBUG] Porter's analysis data found: {analysis}")
            porters_context = f"""
- Supplier Power: {analysis.get('bargaining_power_suppliers', {}).get('intensity', 'Unknown')}
- Buyer Power: {analysis.get('bargaining_power_buyers', {}).get('intensity', 'Unknown')}
- Competitive Rivalry: {analysis.get('competitive_rivalry', {}).get('intensity', 'Unknown')}
- Threat of Substitution: {analysis.get('threat_of_substitution', {}).get('intensity', 'Unknown')}
- Threat of New Entrants: {analysis.get('threat_new_entrants', {}).get('intensity', 'Unknown')}
- Strategic Summary: {analysis.get('summary', 'No summary available')}
"""
            print(f"[DEBUG] Porter's context created: {porters_context}")
        else:
            print(f"[DEBUG] Porter's analysis failed or no data: {porters_result.get('error', 'No error message')}")
    else:
        print("[DEBUG] No material_code provided, skipping Porter's analysis")

    # --- Separate LLM call for strategy with Porter's context ---
    strategy_prompt = build_strategy_prompt(material_name, vendor, date, signals, news_text, porters_context)
    strategy_results = call_gemini(strategy_prompt)

    # --- Separate LLM call for market update questions ---
    market_update_prompt = build_market_update_prompt(material_name, vendor, date, signals, news_text)
    market_update_results = call_gemini(market_update_prompt)
    
    response = {
        "success": True,
        "material_code": material_code,
        "material_name": material_name,
        "vendor": vendor,
        "date": date,
        "strategy": {
            "buyerAvoid": strategy_results.get("buyerAvoid", []),
            "supplierAvoid": strategy_results.get("supplierAvoid", [])
        },
        "marketUpdate": {
            "questionsToAsk": market_update_results.get("questionsToAsk", [])
        },
        "analysis_date": datetime.utcnow().isoformat()
    }
    print(f"response: {response}")
    return response


def lambda_handler(event, context):
    try:
        return generate_avoids(event)
    except Exception as e:
        return {"success": False, "error": str(e)}
