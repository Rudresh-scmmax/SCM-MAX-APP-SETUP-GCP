import math
import pandas as pd
import os
import psycopg2
from psycopg2.extras import RealDictCursor, execute_values

import hashlib


def compute_row_hash(row, columns):
    concat = '|'.join([str(row[col]) if pd.notnull(row[col]) else '' for col in columns])
    return hashlib.sha256(concat.encode('utf-8')).hexdigest()


def compute_row_hash(row, columns):
    concat = '|'.join([str(row[col]) if pd.notnull(row[col]) else '' for col in columns])
    return hashlib.sha256(concat.encode('utf-8')).hexdigest()

def insert_excel_to_procurement_history(file_path, column_mapping=None):
    """
    Reads an Excel file and inserts its rows into the procurement_history table.
    Uses the same DB credentials as DatabaseManager.
    Only inserts rows where item_description matches (case-insensitive) a master_material entry.
    """
    print(f"Reading file: {file_path}")
    try:
        df = pd.read_csv(file_path, encoding='utf-8')
        print("Read CSV with utf-8 encoding.")
    except UnicodeDecodeError:
        df = pd.read_csv(file_path, encoding='latin1')
        print("Read CSV with latin1 encoding.")
    print(f"Columns after loading: {df.columns.tolist()}")

    # Normalize columns
    df.columns = [col.strip().lower().replace(' ', '_') for col in df.columns]
    print(f"Columns after normalization: {df.columns.tolist()}")

    # Default column mapping if not provided
    if column_mapping is None:
        column_mapping = {
            'operating_unit': 'plant_code',
            'supplier_number': 'supplier_id',
        }

    # Rename columns as per mapping
    df.rename(columns=column_mapping, inplace=True)
    print(f"Columns after renaming: {df.columns.tolist()}")

    # Ensure location_desc exists (set to None if missing)
    if 'location_desc' not in df.columns:
        df['location_desc'] = None

    print("First 3 rows of DataFrame:")
    print(df.head(3).to_string())

    # --- Custom mapping for special materials ---
    special_material_map = {
        'ethylene diamine': 'M002',
        'anhydrous ammonia gas': 'M030',
        'phenol': 'M024',
        'propylene oxide': 'M026',
        'hydrochloric acid conc': 'M033',
        'n-methyl aniline-92%': "M018"
    }

    # Connect to DB to fetch master_material mapping
    conn = None
    try:
        conn = psycopg2.connect(
            host=os.environ.get("DB_HOST"),
            database=os.environ.get("DB_NAME"),
            user=os.environ.get("DB_USER"),
            password=os.environ.get("DB_PASSWORD"),
            port=os.environ.get("DB_PORT"),
            sslmode="require",
            connect_timeout=10
        )
        print("Connected to DB.")
        with conn.cursor() as cur:
            cur.execute("""
                SELECT LOWER(material_description) as item_description, material_code
                FROM master_materials
            """)
            master_map = {row[0]: row[1] for row in cur.fetchall()}
        print(f"Fetched {len(master_map)} master_materials.")

        # Map item_description to material_code (case-insensitive)
        if 'item_description' not in df.columns:
            print("ERROR: 'item_description' column not found in DataFrame columns.")
            print(f"Available columns: {df.columns.tolist()}")
            return

        df['item_description_lower'] = df['item_description'].str.lower()
        print("Created 'item_description_lower' column.")

        # Apply special mapping first
        df['material_code'] = df['item_description_lower'].map(special_material_map)

        # Fill missing material_code using master_map
        df.loc[df['material_code'].isnull(), 'material_code'] = (
            df.loc[df['material_code'].isnull(), 'item_description_lower'].map(master_map)
        )
        print("Mapped material_code from special_material_map and master_materials.")

        # Keep only rows with a valid material_code
        before_count = len(df)
        df = df[df['material_code'].notnull()].copy()
        after_count = len(df)
        print(f"Rows before filtering: {before_count}, after filtering: {after_count}")

        # Prepare for insert
        table_columns = [
            'plant_code', 'location_desc', 'po_number', 'po_date', 'buyer_name',
            'supplier_id', 'supplier_name', 'supplier_site', 'material_code',
            'item_description', 'quantity', 'uom', 'currency', 'exchange_rate',
            'price', 'payment_term', 'base_price_fc', 'freight_terms_dsp',
            'ship_via_lookup_code', 'fob_dsp'
        ]
        insert_columns = [col for col in table_columns if col in df.columns]

        # Compute row_hash for each row
        df['row_hash'] = df.apply(lambda row: compute_row_hash(row, insert_columns), axis=1)
        insert_columns.append('row_hash')

        print(f"Insert columns (with row_hash): {insert_columns}")
        values = df[insert_columns].values.tolist()
        print(f"Prepared {len(values)} rows for insertion.")

        if not values:
            print("No valid rows to insert.")
            return

        # Insert into procurement_history with ON CONFLICT DO NOTHING
        print(f"Inserting {len(values)} rows into procurement_history")
        with conn:
            with conn.cursor() as cur:
                execute_values(
                    cur,
                    f"INSERT INTO procurement_history ({','.join(insert_columns)}) VALUES %s ON CONFLICT (row_hash) DO NOTHING",
                    values
                )
        print("Data inserted successfully.")
    except Exception as e:
        print(f"Error inserting data: {e}")
    finally:
        if conn:
            conn.close()

# insert_excel_to_procurement_history("procurement_history.csv")


import pandas as pd
import psycopg2
from psycopg2.extras import execute_values
import hashlib
import os

def compute_row_hash(row, columns):
    concat = '|'.join([str(row[col]) if pd.notnull(row[col]) else '' for col in columns])
    return hashlib.sha256(concat.encode('utf-8')).hexdigest()

def insert_inventory_csv_to_db(csv_path, db_config=None):
    print(f"Reading inventory CSV: {csv_path}")
    df = pd.read_csv(csv_path)
    print(f"Columns loaded: {df.columns.tolist()}")

    # Step 1: Filter only usable VectorStock
    if "VectorStock" in df.columns:
        before_vs = len(df)
        df = df[df["VectorStock"].astype(str).str.strip().str.lower() == "usable"]
        print(f"Rows after VectorStock filter: {len(df)} (removed {before_vs - len(df)})")

    # Step 1b: Filter only items where item starts with '1'
    if "item" in df.columns:
        before_item = len(df)
        df = df[df["item"].astype(str).str.startswith("1")]
        print(f"Rows after item filter: {len(df)} (removed {before_item - len(df)})")

    # Step 2: Map columns
    column_mapping = {
        "Lot Number": "batch_number",
        "Region": "region",
        "Organization Name": "location",
        "Quantity": "quantity",
        "Product Description": "product_description",
        "Inventory Status": "status",
        "Transaction UOM": "transaction_uom",
    }
    df = df.rename(columns=column_mapping)
    print(f"Columns after renaming: {df.columns.tolist()}")

    # Step 3: Drop rows with missing critical values
    df = df.dropna(subset=["batch_number", "region", "location", "quantity", "product_description"])
    print(f"Rows after dropping missing: {len(df)}")

    # Step 4: Connect to DB and fetch material master
    if db_config is None:
        db_config = {
            "host": os.environ.get("DB_HOST"),
            "database": os.environ.get("DB_NAME"),
            "user": os.environ.get("DB_USER"),
            "password": os.environ.get("DB_PASSWORD"),
            "port": os.environ.get("DB_PORT"),
            "sslmode": "require",
            "connect_timeout": 10
        }
    conn = None
    try:
        conn = psycopg2.connect(**db_config)
        cursor = conn.cursor()
        cursor.execute("SELECT material_code, synonym_name as material_description FROM material_synonyms")
        master_map = {row[1].strip().lower(): row[0] for row in cursor.fetchall()}
        print(f"Fetched {len(master_map)} material descriptions from master_materials.")

        # Step 5: Map product_description to material_code using master (case-insensitive)
        df['material_code'] = df['product_description'].str.strip().str.lower().map(master_map)
        before_filter = len(df)
        df = df[df['material_code'].notnull()].copy()
        print(f"Rows after matching with master: {len(df)} (removed {before_filter - len(df)})")

        # Step 6: Compute row_hash
        insert_columns = ["batch_number", "region", "location", "quantity", "material_code", "status"]
        df['row_hash'] = df.apply(lambda row: compute_row_hash(row, insert_columns), axis=1)
        insert_columns.append('row_hash')

        # Step 7: Prepare values
        values = [
            (
                row["batch_number"],
                row["region"],
                row["location"],
                float(row["quantity"]),
                row["material_code"],
                row.get("status", None),
                row["row_hash"],
                row.get("transaction_uom", None)
            )
            for _, row in df.iterrows()
        ]
        print(f"Prepared {len(values)} rows for insertion.")

        if not values:
            print("No valid rows to insert.")
            return

        # Step 8: Insert with ON CONFLICT DO NOTHING
        insert_query = f"""
        INSERT INTO inventory_level (batch_number, region, location, quantity, material_code, status, row_hash, transaction_uom)
        VALUES %s
        ON CONFLICT (row_hash) DO NOTHING
        """
        execute_values(cursor, insert_query, values)
        conn.commit()
        print("✅ Data inserted successfully")

    except Exception as e:
        print("❌ Error:", e)
    finally:
        if conn:
            cursor.close()
            conn.close()

# Example usage:
# insert_inventory_csv_to_db("your_inventory_file.csv")