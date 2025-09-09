import json
import os
import fitz
from docx import Document
from pptx import Presentation
import tempfile
import psycopg2
import boto3
from langchain_google_genai import ChatGoogleGenerativeAI
import pytesseract
from PIL import Image
import io


pytesseract.pytesseract.tesseract_cmd = "/usr/bin/tesseract"



def takeaways_json_to_text(takeaways_json):
    try:
        # Parse the JSON array string
        points = json.loads(takeaways_json)
        # Join as bullet points, one per line
        return "\n".join(points)
    except Exception as e:
        print(f"[ERROR] Failed to convert takeaways JSON to text: {e}")
        return takeaways_json

def extract_text_from_file(file_path):
    ext = os.path.splitext(file_path)[1].lower()
    content = ""
    print(f"[DEBUG] Extracting text from file: {file_path} (ext: {ext})")
    try:
        if ext == ".pdf":
            doc = fitz.open(file_path)
            for page in doc:
                page_text = page.get_text()
                if page_text.strip():
                    content += page_text + "\n"
            # If no text found, try OCR
            if not content.strip():
                print("[DEBUG] No text found in PDF, attempting OCR on images...")
                for page_num in range(len(doc)):
                    page = doc[page_num]
                    pix = page.get_pixmap()
                    img_bytes = pix.tobytes("png")
                    img = Image.open(io.BytesIO(img_bytes))
                    ocr_text = pytesseract.image_to_string(img)
                    content += ocr_text + "\n"
        elif ext == ".docx":
            doc = Document(file_path)
            for para in doc.paragraphs:
                content += para.text + "\n"
        elif ext == ".pptx":
            prs = Presentation(file_path)
            for slide in prs.slides:
                for shape in slide.shapes:
                    if shape.has_text_frame:
                        content += shape.text + "\n"
        else:
            raise ValueError("Unsupported file type. Use PDF, DOCX, or PPTX.")
    except Exception as e:
        print(f"[ERROR] Failed to extract text: {e}")
        raise
    print(f"[DEBUG] Extracted text length: {len(content)}")
    return content.strip()

def get_takeaways_from_file(file_path):
    print(f"[DEBUG] Getting takeaways from file: {file_path}")
    try:
        text = extract_text_from_file(file_path)
        print(f"[DEBUG] Text for Gemini prompt (first 200 chars): {text[:200]}")
        prompt = f"""
Summarize the following document content into 2-5 key takeaways as bullet points. 
- Each point should start with '-'.
- Return the output as a JSON array of strings, e.g. ["point 1", "point 2", ...].
- Do not include any explanation or markdown, only pure JSON.

Content:
{text[:10000]}
"""
        print(f"[DEBUG] Prompt for Gemini (first 500 chars): {prompt[:500]}")
        gemini_client = ChatGoogleGenerativeAI(
            model="gemini-1.5-pro",
            google_api_key=os.environ.get("GOOGLE_API_KEY")
        )
        response = gemini_client.invoke(prompt)
        print(f"[DEBUG] Gemini raw response: {response}")
        result_text = response.content.strip()
        print(f"[DEBUG] Gemini response content: {result_text}")
        cleaned = result_text.replace("```json", "").replace("```", "").strip()
        print(f"[DEBUG] Cleaned takeaways: {cleaned}")
        return cleaned
    except Exception as e:
        print(f"[ERROR] Error in get_takeaways_from_file: {e}")
        raise

def lambda_handler(event, context=None):
    # 1. Get S3 info from event
    print("Received event:", json.dumps(event, indent=2))
    s3 = boto3.client('s3')
    record = event['Records'][0]
    bucket = record['s3']['bucket']['name']
    key = record['s3']['object']['key']

    # 2. Get object metadata (rowid)
    obj = s3.head_object(Bucket=bucket, Key=key)
    rowid = obj['Metadata'].get('rowid')
    print(f"Extracted rowid from metadata: {rowid}")
    if not rowid:
        return {"statusCode": 400, "body": "rowid not found in metadata"}

    # 3. Download file to temp
    ext = os.path.splitext(key)[1].lower()
    print(f"Downloading file from s3://{bucket}/{key} to temporary file with extension {ext}")
    with tempfile.NamedTemporaryFile(delete=False, suffix=ext) as tmp:
        s3.download_fileobj(bucket, key, tmp)
        tmp_path = tmp.name

    print(f"Downloaded file to temporary path: {tmp_path}")
    # 4. Extract takeaways
    takeaways_json = get_takeaways_from_file(tmp_path)
    takeaways_text = takeaways_json_to_text(takeaways_json)
    os.remove(tmp_path)

    # 5. Update DB (Postgres example)
        # 5. Update DB (Postgres example)
    try:
        print(f"[DEBUG] Connecting to DB with host={os.environ['DB_HOST']}, dbname={os.environ['DB_NAME']}, user={os.environ['DB_USER']}")
        conn = psycopg2.connect(
            host=os.environ['DB_HOST'],
            port=os.environ.get('DB_PORT', 5432),
            dbname=os.environ['DB_NAME'],
            user=os.environ['DB_USER'],
            password=os.environ['DB_PASSWORD'],
            sslmode='require'
        )
        cur = conn.cursor()
        print(f"[DEBUG] Executing query: UPDATE fact-pack SET key_highlights = %s WHERE id = %s with values ({takeaways_text}, {rowid})")
        cur.execute(
            "UPDATE fact-pack SET key_highlights = %s WHERE id = %s",
            (takeaways_text, int(rowid))
        )
        print(f"[DEBUG] Rows affected: {cur.rowcount}")
        if cur.rowcount == 0:
            print(f"[WARNING] No rows updated. Check if id={rowid} exists in fact-pack.")
        conn.commit()
        cur.close()
        conn.close()
        print("[DEBUG] DB update committed and connection closed")
    except Exception as e:
        print(f"[ERROR] DB update error: {str(e)}")
        return {"statusCode": 500, "body": f"DB update error: {str(e)}"}

    return {
        "statusCode": 200,
        "body": json.dumps({"rowid": rowid, "takeaways": takeaways_text})
    }

