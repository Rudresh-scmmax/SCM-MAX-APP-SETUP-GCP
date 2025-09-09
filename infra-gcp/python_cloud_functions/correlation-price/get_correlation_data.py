import math
import pandas as pd
import os
import psycopg2
from psycopg2.extras import RealDictCursor
import json

from db_insert_script import insert_excel_to_procurement_history, insert_inventory_csv_to_db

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
        except Exception as e:
            print(f"Database connection error: {str(e)}")
            return False
        return True

    def disconnect(self):
        if self.cursor:
            self.cursor.close()
        if self.conn:
            self.conn.close()

    def fetch_material_price_history(self):
        if not self.connect():
            return None
        try:
            self.cursor.execute("""
                SELECT material_code, date, price_per_uom
                FROM material_price_history
            """)
            rows = self.cursor.fetchall()
            return pd.DataFrame(rows)
        finally:
            self.disconnect()

def get_material_correlations(target_material='M001'):
    db_manager = DatabaseManager()
    df = db_manager.fetch_material_price_history()
    print(f"Fetched {len(df)} rows from material_price_history")
    if df is None or df.empty:
        return None, None, None

    # Use 'date' column, cast to datetime
    df['date'] = pd.to_datetime(df['date'], format='%Y-%m-%d', errors='coerce')
    df['price_per_uom'] = pd.to_numeric(df['price_per_uom'], errors='coerce')
    df['year_month'] = df['date'].dt.to_period('M')
    monthly_avg = (
        df.groupby(['year_month', 'material_code'])['price_per_uom']
        .mean()
        .reset_index()
    )
    pivot_df = monthly_avg.pivot_table(index='year_month', columns='material_code', values='price_per_uom')
    filled_df = pivot_df.ffill().bfill()
    correlation_matrix = filled_df.corr()

    if target_material not in correlation_matrix.columns:
        return None, None, None

    material_correlations = correlation_matrix[target_material].drop(labels=[target_material])
    material_correlations = material_correlations.sort_values(ascending=False)

    most_correlated = material_correlations.idxmax()
    most_correlation_value = material_correlations.max()
    print(f"Most correlated material for {target_material}: {most_correlated} with correlation value: {most_correlation_value}")
    return most_correlated, most_correlation_value, material_correlations.to_dict()

def lambda_handler(event, context=None):

    # insert_inventory_csv_to_db("inventory_data.csv")
    # insert_excel_to_procurement_history("procurement_history.csv")
    
    material_code = None
    print("Received event:", json.dumps(event, indent=2))
    if isinstance(event, dict):
        if 'body' in event and isinstance(event['body'], str):
            try:
                body = json.loads(event['body'])
                material_code = body.get('material_code')
            except Exception:
                pass
        elif 'material_code' in event:
            material_code = event['material_code']

    if not material_code:
        return {
            "statusCode": 400,
            "body": json.dumps({"error": "material_code parameter is required"})
        }
    print(f"Processing material_code: {material_code}")
    most_corr, corr_value, all_corrs = get_material_correlations(material_code)
    if most_corr is None:
        return {
            "statusCode": 404,
            "body": json.dumps({"error": f"No correlation data found for material_code {material_code}"})
        }
    
    if all_corrs:
        all_corrs = {k: (None if (v is None or (isinstance(v, float) and math.isnan(v))) else v) for k, v in all_corrs.items()}

    if corr_value is not None and (isinstance(corr_value, float) and math.isnan(corr_value)):
        corr_value = None

    if most_corr is not None and (isinstance(most_corr, float) and math.isnan(most_corr)):
        most_corr = None

    return {
        "statusCode": 200,
        "body": json.dumps({
            "target_material": material_code,
            "most_correlated_material": most_corr,
            "correlation_value": corr_value,
            "all_correlations": all_corrs
        })
    }

# For local testing
# if __name__ == "__main__":
#     # Example local test
#     most_corr, corr_value, all_corrs = get_material_correlations('M001')
#     print("Most correlated:", most_corr, corr_value)
#     print("All correlations:", all_corrs)