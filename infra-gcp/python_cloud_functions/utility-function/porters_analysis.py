from langchain_google_genai import ChatGoogleGenerativeAI
import psycopg2
from psycopg2.extras import RealDictCursor
from datetime import datetime
from typing import Dict, List, Optional, Any
import json

# ---- CONFIGURATION ----
DB_CONFIG = {
    "host": "my-postgres-db.cqv8cisuuyq1.us-east-1.rds.amazonaws.com",
    "database": "myapp", 
    "user": "adminuser",
    "password": "j64h2PdqpD4ZGe6XTO8a",
    "port": "5432"
}

GEMINI_API_KEY = "AIzaSyCJOaGhkqZxQaWSncSuqFp7uvpfs_5iIxE"

def get_db_connection():
    """Establish database connection"""
    try:
        conn = psycopg2.connect(**DB_CONFIG)
        return conn
    except Exception as e:
        raise Exception(f"Error connecting to database: {e}")

def get_material_data(material_code: str) -> List[Dict]:
    """
    Retrieve material price history data from database
    """
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor(cursor_factory=RealDictCursor)
        
        query = """
        SELECT material_code, date, news_insights_obj 
        FROM material_price_history 
        WHERE material_code = %s
        ORDER BY date DESC
        """
        
        cursor.execute(query, (material_code,))
        results = cursor.fetchall()
        
        data = []
        for record in results:
            data.append({
                'material_code': record['material_code'],
                'date': str(record['date']),
                'news_insights_obj': record['news_insights_obj']
            })
        
        return data
        
    except Exception as e:
        raise Exception(f"Error querying material data: {e}")
    finally:
        conn.close()

def get_takeaways(material_code: str) -> List[Dict]:
    """
    Retrieve takeaways data from database
    """
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor(cursor_factory=RealDictCursor)
        
        query = """
        SELECT publication, report_link, published_date, material_code, takeaway 
        FROM takeaways 
        WHERE material_code = %s
        ORDER BY published_date DESC
        """
        
        cursor.execute(query, (material_code,))
        results = cursor.fetchall()
        
        data = []
        for record in results:
            data.append({
                'publication': record['publication'],
                'report_link': record['report_link'],
                'published_date': str(record['published_date']),
                'material_code': record['material_code'],
                'takeaway': record['takeaway']
            })
        
        return data
        
    except Exception as e:
        raise Exception(f"Error querying takeaways: {e}")
    finally:
        conn.close()

def get_material_name(material_code: str) -> Optional[str]:
    """
    Retrieve material name from master_materials table using material code.
    """
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        query = """
            SELECT material_description as material_name
            FROM master_materials
            WHERE material_code = %s
            LIMIT 1
        """
        cursor.execute(query, (material_code,))
        result = cursor.fetchone()
        return result[0] if result else None
    except Exception as e:
        return None
    finally:
        conn.close()

def analyze_with_gemini(material_code: str, material_name: Optional[str], material_data: List[Dict], takeaways: List[Dict]) -> Dict:
    """
    Analyze data using Gemini for Porter's Five Forces
    """
    try:
        gemini_client = ChatGoogleGenerativeAI(
            model="gemini-1.5-pro",
            google_api_key=GEMINI_API_KEY
        )
        
        # Use material name if available, otherwise fall back to material code
        material_display_name = material_name if material_name else material_code
        
        prompt = f"""
You are an expert business strategy analyst.

Analyze the following data for {material_display_name} and provide a Porter's Five Forces analysis.

Material Price History Data: {material_data}
Market Takeaways: {takeaways}

Based on this data, provide a comprehensive Porter's Five Forces analysis.

Return your analysis in this exact JSON format:
{{
    "material_name": "{material_display_name}",
    "threat_of_substitution": {{
        "intensity": "Low/Medium/High",
        "description": "Analysis of substitute products for {material_display_name}",
        "factors": ["factor1", "factor2", "factor3"]
    }},
    "bargaining_power_suppliers": {{
        "intensity": "Low/Medium/High", 
        "description": "Analysis of supplier power for {material_display_name}",
        "factors": ["factor1", "factor2", "factor3"]
    }},
    "bargaining_power_buyers": {{
        "intensity": "Low/Medium/High",
        "description": "Analysis of buyer power for {material_display_name}", 
        "factors": ["factor1", "factor2", "factor3"]
    }},
    "competitive_rivalry": {{
        "intensity": "Low/Medium/High",
        "description": "Analysis of competition in the {material_display_name} market",
        "factors": ["factor1", "factor2", "factor3"]
    }},
    "threat_new_entrants": {{
        "intensity": "Low/Medium/High",
        "description": "Analysis of entry barriers in the {material_display_name} market",
        "factors": ["factor1", "factor2", "factor3"]
    }},
    "summary": "Overall strategic assessment for {material_display_name}"
}}

Only return valid JSON. No markdown formatting.
"""
        
        response = gemini_client.invoke(prompt)
        response_text = response.content if hasattr(response, 'content') else str(response)
        
        # Clean response
        clean_text = response_text.strip()
        if clean_text.startswith('```json'):
            clean_text = clean_text[7:]
        if clean_text.endswith('```'):
            clean_text = clean_text[:-3]
        clean_text = clean_text.strip()
        
        analysis = json.loads(clean_text)
        return analysis
        
    except Exception as e:
        raise Exception(f"Error with Gemini API: {e}")

def generate_porters_analysis(material_code: str) -> Dict[str, Any]:
    """
    Main function to generate Porter's Five Forces analysis
    """
    try:
        # Get data from database
        material_data = get_material_data(material_code)
        takeaways = get_takeaways(material_code)
        material_name = get_material_name(material_code)
        
        if not material_data and not takeaways:
            raise Exception(f"No data found for material {material_code}")
        
        # Analyze with Gemini
        analysis_result = analyze_with_gemini(material_code, material_name, material_data, takeaways)
        
        # Return structured response
        return {
            "success": True,
            "material_code": material_code,
            "material_name": material_name or material_code,
            "material_analyzed": material_name if material_name else material_code,
            "analysis_date": datetime.now().isoformat(),
            "porters_analysis": analysis_result,
            "data_points": {
                "material_history": len(material_data),
                "takeaways": len(takeaways)
            },
            "error": None
        }
        
    except Exception as e:
        return {
            "success": False,
            "material_code": material_code,
            "material_name": None,
            "material_analyzed": material_code,
            "analysis_date": datetime.now().isoformat(),
            "porters_analysis": None,
            "data_points": {
                "material_history": 0,
                "takeaways": 0
            },
            "error": str(e)
        }

def lambda_handler(event, context):
    """
    AWS Lambda handler for Porter's Five Forces analysis
    
    Expected event structure:
    {
        "material_code": "M033"
    }
    """
    # Extract parameters from event
    material_code = event.get('material_code')
    
    # Validate required parameters
    if not material_code:
        return {
            "success": False,
            "error": "material_code parameter is required"
        }
    
    # Perform analysis
    result = generate_porters_analysis(material_code)
    return result
