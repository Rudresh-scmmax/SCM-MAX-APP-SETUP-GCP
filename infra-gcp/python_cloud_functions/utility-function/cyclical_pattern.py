from langchain_google_genai import ChatGoogleGenerativeAI
import pandas as pd
import psycopg2
from psycopg2.extras import RealDictCursor
import os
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

def get_historical_price_data(material_code: str, region: str) -> List[Dict]:
    """
    Retrieve historical price data from database
    
    Args:
        material_code: Material code to analyze
        region: Region for price data
        
    Returns:
        List of price records
        
    Raises:
        Exception: If database query fails or no data found
    """
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor(cursor_factory=RealDictCursor)
        
        query = """
        SELECT 
            mph.material_code,
            mph.date as month,
            CAST(mph.price_per_uom AS NUMERIC) as price,
            mph.region,
            TO_CHAR(mph.date::date, 'YYYY-MM') as year_month
        FROM material_price_history mph
        WHERE mph.material_code = %s
            AND mph.region = %s
            AND mph.price_per_uom IS NOT NULL 
            AND mph.price_per_uom != ''
            AND mph.date IS NOT NULL
        ORDER BY mph.date::date
        """
        
        cursor.execute(query, (material_code, region))
        results = cursor.fetchall()
        
        if not results:
            raise Exception(f"No data found for material {material_code} in region {region}")
            
        # Convert to list of dictionaries
        data = []
        for record in results:
            data.append({
                'material_code': record['material_code'],
                'month': record['year_month'],
                'price': float(record['price']),
                'region': record['region']
            })
        
        return data
        
    except Exception as e:
        raise Exception(f"Error querying database: {e}")
    finally:
        conn.close()

def format_data_for_analysis(data: List[Dict]) -> str:
    """
    Format historical price data for Gemini analysis
    
    Args:
        data: List of price records
        
    Returns:
        Formatted string for analysis
    """
    if not data:
        return ""
    
    # Create markdown table
    table_str = "| Month | Price | Region |\n|-------|-------|--------|\n"
    
    for item in data:
        table_str += f"| {item['month']} | {item['price']:.2f} | {item['region']} |\n"
    
    return table_str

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

def analyze_with_gemini(data_text: str, material_code: str, region: str, material_name: Optional[str] = None) -> str:
    """
    Analyze historical price data using Gemini
    """
    try:
        gemini_client = ChatGoogleGenerativeAI(
            model="gemini-1.5-pro",
            google_api_key=GEMINI_API_KEY
        )
        prompt = f"""
You are an expert commodity market analyst.
Here is historical price data for material {material_name} in {region}.

Your task is to analyze whether this material shows **any cyclical pattern** (examples: 6-month, 12-month, 24-month, seasonal).
If no clear cycle is visible, explicitly say so.

Also summarize:
- Is the general price trend rising / falling / stable?
- Where is the current position in the cycle? (eg: approaching peak, approaching bottom)
- Are there any unusual spikes or drops?

Write the result as a **Key Takeaway in 1-2 sentences**, suitable for a business dashboard for procurement managers.

Here is the data:
{data_text}

Only output the Key Takeaway. Do not explain your reasoning.
"""
        response = gemini_client.invoke(prompt)
        text = response.text() if callable(response.text) else response.text
        if not text:
            raise Exception("Empty response from Gemini API")
        return text.strip()
    except Exception as e:
        raise Exception(f"Error with Gemini API: {e}")

def analyze_material_patterns(material_code: str, region: str) -> Dict[str, Any]:
    """
    Main function to analyze material price patterns
    """
    try:
        # Get historical price data from database
        data = get_historical_price_data(material_code, region)
        # Get material name
        material_name = get_material_name(material_code)
        # Format data for analysis
        formatted_data = format_data_for_analysis(data)
        if not formatted_data.strip():
            raise Exception("No formatted data available for analysis")
        # Analyze with Gemini, passing material name
        analysis_result = analyze_with_gemini(formatted_data, material_code, region, material_name)
        # Return structured response
        return {
            "success": True,
            "material_code": material_code,
            "material_name": material_name,
            "region": region,
            "data_points": len(data),
            "analysis_date": datetime.now().isoformat(),
            "key_takeaway": analysis_result,
            "raw_data": data,
            "error": None
        }
    except Exception as e:
        return {
            "success": False,
            "material_code": material_code,
            "material_name": None,
            "region": region,
            "data_points": 0,
            "analysis_date": datetime.now().isoformat(),
            "key_takeaway": None,
            "raw_data": None,
            "error": str(e)
        }

# Lambda handler function
def lambda_handler(event, context):
    """
    AWS Lambda handler for pattern analysis
    
    Expected event structure:
    {
        "material_code": "M036",
        "region": "China - Qingdao"
    }
    """
    # Extract parameters from event
    material_code = event.get('material_code')
    region = event.get('region')
    
    # Validate required parameters
    if not material_code or not region:
        return {
            "success": False,
            "error": "material_code and region parameters are required"
        }
    
    # Perform analysis
    result = analyze_material_patterns(material_code, region)
    return result

