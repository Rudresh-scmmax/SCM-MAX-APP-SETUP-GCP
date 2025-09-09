import pandas as pd
import psycopg2
from psycopg2.extras import RealDictCursor
import os
from datetime import datetime
from typing import Dict, List, Optional, Any
import json
from langchain_google_genai import ChatGoogleGenerativeAI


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

def get_material_price_data(material_codes: List[str]) -> pd.DataFrame:
    """
    Retrieve material price history from database
    
    Args:
        material_codes: List of material codes to analyze
        
    Returns:
        DataFrame with price history data
        
    Raises:
        Exception: If database query fails
    """
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor(cursor_factory=RealDictCursor)
        
        query = """
        SELECT 
            mph.material_code,
            mph.date,
            CAST(mph.price_per_uom AS NUMERIC) as price,
            EXTRACT(YEAR FROM mph.date::date) as year,
            EXTRACT(MONTH FROM mph.date::date) as month,
            TO_CHAR(mph.date::date, 'YYYY-MM') as year_month
        FROM material_price_history mph
        WHERE mph.material_code = ANY(%s)
            AND mph.price_per_uom IS NOT NULL 
            AND mph.price_per_uom != ''
            AND mph.date IS NOT NULL
        ORDER BY mph.material_code, mph.date::date
        """
        
        cursor.execute(query, (material_codes,))
        results = cursor.fetchall()
        
        if not results:
            raise Exception(f"No data found for material codes: {material_codes}")
        
        # Convert to DataFrame
        df = pd.DataFrame(results)
        return df
        
    except Exception as e:
        raise Exception(f"Error querying database: {e}")
    finally:
        conn.close()

def process_material_data(df: pd.DataFrame) -> Dict[str, List[Dict]]:
    """
    Process the material data to calculate monthly averages
    
    Args:
        df: Raw data DataFrame
        
    Returns:
        Dictionary with processed data by material code
    """
    if df is None or df.empty:
        return {}
    
    # Group by material and month, calculate average price
    monthly_data = df.groupby(['material_code', 'year_month'])['price'].mean().reset_index()
    
    # Organize data by material code
    processed_data = {}
    for material_code in monthly_data['material_code'].unique():
        material_df = monthly_data[monthly_data['material_code'] == material_code]
        material_df = material_df.sort_values('year_month')
        processed_data[material_code] = material_df.to_dict('records')
    
    return processed_data

# Add get_material_name function from cyclical_pattern.py

def get_material_name(material_code: str) -> Optional[str]:
    """
    Retrieve material name from master_material table using material code.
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
        raise Exception(f"Error fetching material name: {e}")
    finally:
        conn.close()

# Update format_data_for_gemini to use material names

def format_data_for_gemini(processed_data: Dict[str, List[Dict]], material_names: Dict[str, str]) -> str:
    """
    Format the processed data for Gemini analysis, using material names.
    """
    full_prompt_text = ""
    for material_code, records in processed_data.items():
        if not records:
            continue
        material_name = material_names.get(material_code, material_code)
        formatted_text = f"Material: {material_name} (Code: {material_code})\n"
        formatted_text += "Month\tAvg Price\n"
        formatted_text += "----------------------\n"
        for record in records:
            formatted_text += f"{record['year_month']}\t{record['price']:.2f}\n"
        formatted_text += "\n"
        full_prompt_text += formatted_text
    return full_prompt_text

def analyze_with_gemini(data_text: str, material_names: Dict[str, str]) -> str:
    """
    Analyze the material price data using Gemini
    
    Args:
        data_text: Formatted price data
        material_codes: List of material codes being analyzed
        
    Returns:
        Analysis result
        
    Raises:
        Exception: If Gemini API call fails
    """
    try:
        # Configure Gemini
        gemini_client = ChatGoogleGenerativeAI(
            model="gemini-1.5-pro",
            google_api_key=GEMINI_API_KEY
        )
        
        name_list = [material_names.get(code, code) for code in material_names]
        prompt = f"""
You are an expert in procurement analytics and market trend analysis. Below is average monthly price data for materials: {', '.join(name_list)}.

Your task:
1. Analyze the data to detect:
   - Seasonal or multi-year cycles
   - Long-term trends (upward, downward, stable)
   - Significant price anomalies or outliers
   - Correlation behavior between the materials (are their cycles aligned or different?)

2. Write a "Key Takeaways" summary suitable for a procurement dashboard.

Guidelines:
- Write 1 to 3 short sentences.
- Be precise and factual.
- Mention the presence or absence of cycles.
- Comment on current position in the cycle (e.g. nearing peak, bottoming out).
- Highlight any major trends or anomalies.
- Use business-friendly language suitable for procurement and finance users.
- Do not include explanations or extra text — only the final Key Takeaways.

Example: "~2 year cycle observed; Prices currently trending upward; Correlated material shows lagging behavior."

Here is the data:
{data_text}

Please provide only the Key Takeaways.
"""
        
        
        response = gemini_client.invoke(prompt)
        
        text = response.text() if callable(response.text) else response.text
        if not text:
            raise Exception("Empty response from Gemini API")
        return text.strip()
        
    except Exception as e:
        raise Exception(f"Error with Gemini API: {e}")

def analyze_material_correlation(material_codes: List[str]) -> Dict[str, Any]:
    """
    Main function to analyze material price correlation
    
    Args:
        material_codes: List of material codes to analyze (minimum 2)
        
    Returns:
        Dict containing analysis results and metadata
    """
    try:
        # Validate input
        if not material_codes or len(material_codes) < 2:
            raise Exception("At least 2 material codes are required for correlation analysis")
        
        # Get data from database
        df = get_material_price_data(material_codes)
        
        # Process data
        processed_data = process_material_data(df)
        
        if not processed_data:
            raise Exception("No processed data available for analysis")
        
        # Validate that we have data for all requested materials
        material_codes = list(processed_data.keys())
        if len(material_codes) < 2:
            raise Exception(f"Data found for only {len(material_codes)} materials, need at least 2")
        
        # Fetch material names for all codes
        material_names = {code: get_material_name(code) or code for code in processed_data.keys()}

        # Format for Gemini
        formatted_text = format_data_for_gemini(processed_data, material_names)
        
        if not formatted_text.strip():
            raise Exception("No formatted data available for analysis")
        
        # Analyze with Gemini
        analysis_result = analyze_with_gemini(formatted_text, material_names)
        
        # Calculate summary statistics
        total_data_points = sum(len(records) for records in processed_data.values())
        
        # Return structured response, include material_names for frontend
        return {
            "success": True,
            "material_codes": material_codes,
            "materials_analyzed": [material_names.get(code, code) for code in material_codes],
            "total_data_points": total_data_points,
            "analysis_date": datetime.now().isoformat(),
            "key_takeaway": analysis_result,
            "processed_data": processed_data,
            "material_names": material_names,
            "error": None
        }
        
    except Exception as e:
        return {
            "success": False,
            "material_codes": material_codes,
            "materials_analyzed": [],
            "total_data_points": 0,
            "analysis_date": datetime.now().isoformat(),
            "key_takeaway": None,
            "processed_data": None,
            "material_names": {},
            "error": str(e)
        }

# Lambda handler function
def lambda_handler(event, context):
    """
    AWS Lambda handler for correlation analysis
    
    Expected event structure:
    {
        "material_codes": ["M037", "M036"]
    }
    """
    # Extract parameters from event
    material_codes = event.get('material_codes')
    
    # Validate required parameters
    if not material_codes or not isinstance(material_codes, list) or len(material_codes) < 2:
        return {
            "success": False,
            "error": "material_codes must be an array with at least 2 material codes"
        }
    
    # Perform analysis
    result = analyze_material_correlation(material_codes)
    return result

