import json
import os
import base64
import psycopg2
from psycopg2.extras import RealDictCursor
import PyPDF2
from openpyxl import Workbook
from datetime import date
import requests
import re
import http.client
from io import BytesIO
import boto3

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
            print(f"Database connection error: {str(e)}")
            return False

    def disconnect(self):
        if self.cursor:
            self.cursor.close()
        if self.conn:
            self.conn.close()
            print("Database connection closed")

    def create_quotations_table(self):
        try:
            self.cursor.execute("""
                CREATE TABLE IF NOT EXISTS quotations (
                    id SERIAL PRIMARY KEY,
                    material_code VARCHAR(50),
                    vendor_name VARCHAR(255),
                    price_per_unit NUMERIC,
                    currency VARCHAR(10),
                    country_of_origin VARCHAR(100),
                    quote_date DATE DEFAULT CURRENT_DATE
                );
            """)
            self.conn.commit()
            print("Quotations table ensured")
        except Exception as e:
            print(f"Error creating quotations table: {e}")

    def insert_quotation(self, material_code, vendor_name, price_per_unit, currency, country_of_origin):
        try:
            self.cursor.execute("""
                INSERT INTO quotations (material_code, vendor_name, price_per_unit, currency, country_of_origin)
                VALUES (%s, %s, %s, %s, %s)
            """, (material_code, vendor_name, price_per_unit, currency, country_of_origin))
            self.conn.commit()
            print(f"Quotation inserted: {vendor_name} - {material_code}")
        except Exception as e:
            print(f"Error inserting quotation: {e}")

    def generate_excel_report_from_db(self, filename='quotations_report.xlsx'):
        try:
            self.cursor.execute("SELECT material_code, vendor_name, price_per_unit, currency, country_of_origin, quote_date FROM quotations")
            rows = self.cursor.fetchall()

            wb = Workbook()
            ws = wb.active
            ws.title = "Quotations"
            ws.append(['Material Code', 'Vendor', 'Price/Unit', 'Currency', 'Country of Origin', 'Quote Date'])
            for row in rows:
                ws.append([row['material_code'], row['vendor_name'], row['price_per_unit'], 
                          row['currency'], row['country_of_origin'], row['quote_date']])
            
            # Save to BytesIO for Lambda (no local file system)
            excel_buffer = BytesIO()
            wb.save(excel_buffer)
            excel_buffer.seek(0)
            
            print(f"Excel report generated with {len(rows)} records")
            return excel_buffer
        except Exception as e:
            print(f"Error generating Excel report: {e}")
            return None

    def update_quotation_by_id(self, row_id, **fields):
        set_clause = ', '.join([f"{k} = %s" for k in fields.keys()])
        values = list(fields.values())
        values.append(row_id)
        sql = f"UPDATE quotations SET {set_clause} WHERE id = %s"
        self.cursor.execute(sql, values)
        self.conn.commit()

def g_search(query):
    """Perform a Google API search using the specified query."""
    try:
        conn = http.client.HTTPSConnection("google.serper.dev")
        X_API_KEY = os.environ.get('SERPER_API_KEY', '362de99dbd1b66f05282fd62aa1aa832001047a2')

        payload = json.dumps({"q": query})
        headers = {
            'X-API-KEY': X_API_KEY,
            'Content-Type': 'application/json'
        }

        conn.request("POST", "/search", payload, headers)
        res = conn.getresponse()
        data = res.read()
        search_results = data.decode("utf-8")
        return search_results
    except Exception as e:
        print(f"Error in Google search: {e}")
        return "{}"

def search_material_price(raw_material):
    """Search for the current market price of the given raw material in USD."""
    search_result = g_search(f"What is the current market price for {raw_material} in USD?")
    return search_result

def process_price(input_text):
    """Extract price using Gemini API."""
    try:
        url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent"
        api_key = os.environ.get('GEMINI_API_KEY', 'AIzaSyAkOhIn905jdz6t0qcK2xR1UOp5z-bKeUM')

        headers = {"Content-Type": "application/json"}
        data = {
            "contents": [{
                "parts": [{
                    "text": f"You are an agent helping industrial chemical procurement. read the json and return the appropriate unit price as integer {input_text}\n Return only one price and return it as an integer. Do not return more than one value"
                }]
            }]
        }

        url_with_key = f"{url}?key={api_key}"
        response = requests.post(url_with_key, headers=headers, json=data)

        if response.status_code != 200:
            return {"error": f"API error: {response.status_code}"}

        content = response.json()
        parts = content.get('candidates', [])[0].get('content', {}).get('parts', [])
        json_text = parts[0]['text'] if parts else ""
        return json_text
    except Exception as e:
        print(f"Error in process_price: {e}")
        return "0"

def process_text(input_text):
    """Extract details from input text using Gemini API."""
    try:
        url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent"
        api_key = os.environ.get('GEMINI_API_KEY', 'AIzaSyAkOhIn905jdz6t0qcK2xR1UOp5z-bKeUM')

        headers = {"Content-Type": "application/json"}
        data = {
            "contents": [{
                "parts": [{
                    "text": f"Extract the details of Raw Material, Vendor Name, minimum Price per Unit, Units, and Currency from following text. \n text: {input_text}\nGenerate a JSON object. Include the following keys: \"Raw_Material\" (string), \"Vendor_Name\" (string), \"Price_per_Unit\" (integer), \"Currency\" (string), and \"Country_of_Origin\" (an array of strings)."
                }]
            }]
        }

        url_with_key = f"{url}?key={api_key}"
        response = requests.post(url_with_key, headers=headers, json=data)

        if response.status_code != 200:
            return {"error": f"API error: {response.status_code}"}

        content = response.json()
        parts = content.get('candidates', [])[0].get('content', {}).get('parts', [])
        json_text = parts[0]['text'] if parts else ""

        json_pattern = r"```json\n(.*?)\n```"
        match = re.search(json_pattern, json_text, re.DOTALL)

        if match:
            json_data = match.group(1)
            details = json.loads(json_data)

            # Search for additional details
            raw_material = details.get("Raw_Material", "")
            price_details = search_material_price(raw_material)
            price = process_price(price_details)

            return {
                "country_of_origin": details.get("Country_of_Origin", ""),
                "pricing": details.get("Price_per_Unit", []),
                "raw_material": raw_material,
                "vendor_name": details.get("Vendor_Name", ""),
                "currency": details.get("Currency", ""),
                "price": price
            }
        else:
            return {"error": "No JSON data found in the API response"}

    except Exception as e:
        print(f"Error in process_text: {e}")
        return {"error": f"An unexpected error occurred: {e}"}

def is_float(element):
    """Check if element can be converted to float."""
    try:
        float(element)
        return True
    except ValueError:
        return False

def analyze_quotes(processed_files):
    """Analyze multiple quotes and provide recommendations."""
    if not processed_files:
        return None
    
    # Find the lowest price
    prices = []
    for quote in processed_files:
        pricing = quote.get('pricing')
        if pricing is None:
            prices.append(float('inf'))
        elif isinstance(pricing, (int, float)):
            prices.append(float(pricing))
        elif isinstance(pricing, str):
            try:
                prices.append(float(pricing))
            except ValueError:
                prices.append(float('inf'))
        elif isinstance(pricing, list):
            try:
                valid_numbers = [float(num) for num in pricing if isinstance(num, (int, float, str)) and is_float(num)]
                if valid_numbers:
                    prices.append(min(valid_numbers))
                else:
                    prices.append(float('inf'))
            except ValueError:
                prices.append(float('inf'))
        else:
            prices.append(float('inf'))

    min_price = min(prices)
    best_price_index = prices.index(min_price)
    
    # Compare prices and create analysis
    analysis = {
        'best_choice': processed_files[best_price_index],
        'price_comparison': [],
        'recommendation': ''
    }
    
    # Calculate price differences
    for i, quote in enumerate(processed_files):
        pricing = quote.get('pricing', 0)
        if isinstance(pricing, list):
            price_list = [float(p) for p in pricing if is_float(p)]
            price = min(price_list) if price_list else 0
        elif pricing is None:
            price = 0
        else:
            price = float(quote.get('pricing', 0))
        
        difference = ((price - min_price) / min_price) * 100 if min_price > 0 else 0
        analysis['price_comparison'].append({
            'vendor': quote.get('vendor_name'),
            'price': price,
            'difference_percentage': round(difference, 2)
        })
    
    # Generate recommendation
    best_vendor = processed_files[best_price_index].get('vendor_name')
    best_price = processed_files[best_price_index].get('price')
    raw_material = processed_files[best_price_index].get('raw_material')
    
    analysis['recommendation'] = f"Based on the price comparison, {best_vendor} offers the best value for {raw_material} at ${best_price}. "
    
    # Add additional insights
    if len(processed_files) > 1:
        second_best = sorted(analysis['price_comparison'], key=lambda x: x['price'])[1]
        price_difference = second_best['difference_percentage']
        analysis['recommendation'] += f"This is {price_difference}% lower than the next best option from {second_best['vendor']}."
    
    return analysis

def extract_text_from_pdf(pdf_data):
    """Extract text from PDF binary data."""
    try:
        pdf_file = BytesIO(pdf_data)
        pdf_reader = PyPDF2.PdfReader(pdf_file)
        full_text = "".join([page.extract_text() for page in pdf_reader.pages])
        return full_text
    except Exception as e:
        print(f"Error extracting text from PDF: {e}")
        return ""

def lambda_handler(event=None, context=None):
    """
    Lambda handler for processing a batch of PDF files from S3 and updating DB rows using rowid from S3 metadata.
    """
    print(f"Lambda handler invoked: event={event}")
    try:
        if not event or 'body' not in event:
            return {
                'statusCode': 400, 
                'body': json.dumps({'error': 'No body in event'})
            }
        payload = json.loads(event['body']) if isinstance(event['body'], str) else event['body']
        batch_id = payload.get('batch_id')
        if not batch_id:
            return {
                'statusCode': 400, 
                'body': json.dumps({'error': 'No batch_id provided'})
            }
        print(f"Received batch_id: {batch_id}")
        db_manager = DatabaseManager()
        if not db_manager.connect():
            return {
                'statusCode': 500, 
                'body': json.dumps({'error': 'Database connection failed'})
            }
        # Retrieve all pdf_keys for the batch_id
        db_manager.cursor.execute("SELECT pdf_key FROM quotations WHERE batch_id = %s", (batch_id,))
        rows = db_manager.cursor.fetchall()
        pdf_keys = [row['pdf_key'] for row in rows if row.get('pdf_key')]
        print(f"Found {len(pdf_keys)} PDF keys for batch_id {batch_id}")
        if not pdf_keys:
            db_manager.disconnect()
            return {
                'statusCode': 404, 
                'body': json.dumps({'error': 'No PDF files found for this batch_id'})
            }
        s3 = boto3.client('s3')
        bucket_name = 'private-bucket-pdf-scm-v1'
        processed_data = []
        for key in pdf_keys:
            try:
                print(f"Downloading {key} from S3 bucket {bucket_name}")
                s3_obj = s3.get_object(Bucket=bucket_name, Key=key)
                pdf_bytes = s3_obj['Body'].read()
                # Get rowid from S3 metadata
                head_obj = s3.head_object(Bucket=bucket_name, Key=key)
                rowid = head_obj['Metadata'].get('rowid')
                print(f"Extracted rowid from metadata: {rowid}")
                if not rowid:
                    print(f"No rowid found in metadata for {key}")
                    continue
                text = extract_text_from_pdf(pdf_bytes)
                if text:
                    result = process_text(text)
                    if not isinstance(result, dict) or 'error' not in result:
                        processed_data.append(result)
                        # Update the DB row using rowid
                        db_manager.update_quotation_by_id(
                            rowid,
                            material_code=result.get('raw_material', ''),
                            vendor_name=result.get('vendor_name', ''),
                            price_per_unit=result.get('pricing', 0),
                            currency=result.get('currency', ''),
                            country_of_origin=", ".join(result.get('country_of_origin', []))
                        )
                        print(f"Successfully processed and updated DB for PDF {key} (rowid={rowid})")
                    else:
                        print(f"Error processing PDF {key}: {result.get('error')}")
                else:
                    print(f"No text extracted from PDF {key}")
            except Exception as e:
                print(f"Error processing PDF {key}: {e}")
                continue
        db_manager.disconnect()
        if not processed_data:
            return {
                'statusCode': 400,
                'body': json.dumps({'error': 'No valid quote data extracted from PDFs'})
            }
        analysis = analyze_quotes(processed_data)
        print("Quote analysis completed")
        return {
            'statusCode': 200, 
            'body': json.dumps({
                'message': f'Successfully processed {len(processed_data)} out of {len(pdf_keys)} PDF files',
                'processed_count': len(processed_data),
                'total_files': len(pdf_keys),
                'processed_data': processed_data,
                'analysis': analysis,
                'batch_id': batch_id
            })
        }
    except Exception as e:
        print(f"Error in lambda_handler: {e}")
        return {
            'statusCode': 500, 
            'body': json.dumps({'error': f'Lambda execution failed: {e}'})
        }

