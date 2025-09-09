import json
import os
import base64
import psycopg2
from psycopg2.extras import RealDictCursor
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from datetime import datetime, timezone
import google.generativeai as genai
import hashlib
from rapidfuzz import process, fuzz
from typing import Optional  



SCOPES = ['https://www.googleapis.com/auth/gmail.readonly']
TOKEN_FILE = 'token.json'
CREDENTIALS_FILE = 'credentials.json'

# Set Gemini API key
os.environ["GOOGLE_API_KEY"] = "AIzaSyCJOaGhkqZxQaWSncSuqFp7uvpfs_5iIxE"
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

    def _get_material_code(self, material: Optional[str],
                       score_cutoff: int = 80) -> Optional[str]:
        """
        Return the best-matching material_code using RapidFuzz.
        If nothing meets score_cutoff or material is None/blank, return None.
        """
        if not material:
            return None

        self.cursor.execute(
            "SELECT material_code, material_description FROM master_materials"
        )
        rows = self.cursor.fetchall()
        if not rows:
            return None

        choices = {r["material_description"]: r["material_code"] for r in rows}

        best = process.extractOne(
            material,
            choices.keys(),
            scorer=fuzz.WRatio,
            processor=str.lower,
            score_cutoff=score_cutoff,
        )
        return choices[best[0]] if best else None
    def insert_email(self, gmail_id, sender, subject, body, received_at):
        try:
            self.connect()
            self.cursor.execute("""
                INSERT INTO emails (gmail_id, sender, subject, body, received_at)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT (gmail_id) DO NOTHING
            """, (gmail_id, sender, subject, body, received_at))
            self.conn.commit()
        except Exception as e:
            print(f"[ERROR] Failed to insert email: {e}")
        finally:
            self.disconnect()
        
    def insert_mom(self, gmail_id, date, supplier, link_to_mom, key_takeaway, region, material):
        try:
            self.connect()
            material_code = self._get_material_code(material)

            print(f"[LOG] Attempting to insert MoM: gmail_id={gmail_id}, date={date}, supplier={supplier}, link_to_mom={link_to_mom}, key_takeaway={key_takeaway}, region={region}, material_code={material_code}")

            self.cursor.execute("""
                INSERT INTO meeting_minutes (gmail_id, date, supplier, link_to_mom, key_takeaway, region, material_code)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (gmail_id) DO NOTHING
            """, (gmail_id, date, supplier, link_to_mom, key_takeaway, region, material_code))
            self.conn.commit()
            print("[LOG] Insert committed.")
        except Exception as e:
            print(f"[ERROR] Failed to insert MoM: {e}")
        finally:
            self.disconnect()

    def insert_jdp(self, gmail_id, supplier, project, mom_link, key_takeaway, next_action_point, responsibility, region, material):
        try:
            self.connect()
            material_code = self._get_material_code(material)

            self.cursor.execute("""
                INSERT INTO joint_development_projects
                (gmail_id, supplier, project, mom_link, key_takeaway, next_action_point, responsibility, region, material_code)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (gmail_id) DO NOTHING
            """, (gmail_id, supplier, project, mom_link, key_takeaway, next_action_point, responsibility, region, material_code))
            self.conn.commit()
            print("[LOG] JDP Insert committed.")
        except Exception as e:
            print(f"[ERROR] Failed to insert JDP: {e}")
        finally:
            self.disconnect()
    
    def insert_mpe(self, gmail_id, date, supplier, event, mom_link, key_takeaway, photos_link, region, material):
        try:
            self.connect()
            material_code = self._get_material_code(material)

            self.cursor.execute("""
                INSERT INTO multiple_point_engagements
                (gmail_id, date, supplier, event, mom_link, key_takeaway, photos_link, region, material_code)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (gmail_id) DO NOTHING
            """, (gmail_id, date, supplier, event, mom_link, key_takeaway, photos_link, region, material_code))
            self.conn.commit()
            print("[LOG] MPE Insert committed.")
        except Exception as e:
            print(f"[ERROR] Failed to insert MPE: {e}")
        finally:
            self.disconnect()

    def insert_vendor_action_plan(self, gmail_id, open_po, vendor, pending_quantity, schedule, remarks, material, region, created_at=None):
        try:
            self.connect()
            material_code = self._get_material_code(material)
            self.cursor.execute("""
                INSERT INTO vendor_wise_action_plan
                (gmail_id, open_po, vendor, pending_quantity, schedule, remarks, material_code, region, created_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (gmail_id, open_po) DO NOTHING
            """, (
                gmail_id,
                open_po,
                vendor,
                pending_quantity,
                schedule,
                remarks,
                material_code,
                region,
                created_at or datetime.now(timezone.utc)
            ))
            self.conn.commit()
            print("[LOG] Vendor Action Plan Insert committed.")
        except Exception as e:
            print(f"[ERROR] Failed to insert Vendor Action Plan: {e}")
        finally:
            self.disconnect()

def get_gmail_service():
    creds = None
    if os.path.exists(TOKEN_FILE):
        creds = Credentials.from_authorized_user_file(TOKEN_FILE, SCOPES)
    else:
        raise Exception("token.json not found. Run OAuth flow locally and upload token.json with your deployment package.")
    return build('gmail', 'v1', credentials=creds)

def get_email_body(payload):
    def decode_base64(data):
        return base64.urlsafe_b64decode(data).decode('utf-8', errors='ignore')
    if payload.get('mimeType') == 'text/plain' and 'data' in payload.get('body', {}):
        return decode_base64(payload['body']['data'])
    if payload.get('mimeType', '').startswith('multipart/'):
        parts = payload.get('parts', [])
        for part in parts:
            if part.get('mimeType') == 'text/plain' and 'data' in part.get('body', {}):
                return decode_base64(part['body']['data'])
    return "(No plain text body found)"

def extract_mom_structured(subject, body):
    """
    Use Gemini to extract structured MoM data, including region and material, from the email.
    Returns a dict with keys: date, supplier, link_to_mom, key_takeaway, region, material.
    """
    model = genai.GenerativeModel('gemini-1.5-pro')
    prompt = f"""
You are an intelligent assistant extracting structured data from emails.

Extract ONLY if the email is a summary of a meeting, contains minutes of meeting (MoM), or explicitly documents a discussion with clear outcomes, action points, or responsibilities. Do NOT extract for general business correspondence, quotations, or informal discussions.

If the email qualifies, extract the following fields and return them as a valid JSON object inside a markdown code block (```json ... ```):

- **date**: Date of the meeting in format "DD MMM YYYY" (e.g., "15 Dec 2024") (null if not present)
- **supplier**: Name of the company or organization the meeting was with (null if not present)
- **link_to_mom**: A URL if available in the email body (null if not present)
- **key_takeaway**: A concise one-sentence summary of the key outcome of the meeting (null if not present)
- **region**: Region mentioned in the email (e.g., "India", "Europe", "Japan") (null if not present)
- **material**: Name of the material discussed (e.g., Acetic Acid, Carbon Black, Glycerine). If not mentioned, return null

### Instructions:
- Only extract if the email is a formal meeting summary, MoM, or contains explicit meeting outcomes and action points.
- Do NOT extract for quotations, proposals, or general business emails.
- Do NOT guess or fabricate values — return `null` if a field is not explicitly found.
- If it is not a meeting-related email, respond exactly with:
**Not a meeting email**

---

**Email Subject**: {subject}

**Email Body**:
{body}
"""
    try:
        response = model.generate_content(prompt)
        result = response.text.strip()
        if "Not a meeting email" in result:
            return None
        import re, json
        match = re.search(r'```json(.*?)```', result, re.DOTALL)
        json_str = match.group(1).strip() if match else result
        mom_data = json.loads(json_str)
        return mom_data
    except Exception as e:
        print(f"[ERROR] Gemini MoM extraction failed: {e}")
        return None


# Add below your extract_mom_structured function
def extract_jdp_structured(subject, body):
    """
    Use Gemini to extract structured Joint Development Project (JDP) data from the email.
    Returns a dict with keys: supplier, project, key_takeaway, next_action_point, responsibility, region, material.
    """
    model = genai.GenerativeModel('gemini-1.5-pro')
    prompt = f"""
You are an intelligent assistant extracting structured data from emails.

Extract ONLY if the email is clearly about a Joint Development Project (JDP), such as project kickoff, progress updates, or meetings specifically mentioning a JDP. Ignore unrelated emails, general business discussions, or quotations.

If the email qualifies, extract the following fields and return them as a valid JSON object inside a markdown code block (```json ... ```):

- **supplier**: Name of the supplier (null if not present)
- **project**: Name of the joint development project (null if not present)
- **key_takeaway**: A concise one-sentence summary of the key outcome of the meeting (null if not present)
- **next_action_point**: The next action point discussed (null if not present)
- **responsibility**: Who is responsible for the next action (null if not present)
- **region**: Region mentioned in the email (e.g., "India", "Europe", "Japan") (null if not present)
- **material**: Name of the material discussed (e.g., Acetic Acid, Carbon Black, Glycerine). If not mentioned, return null

### Instructions:
- Only extract if the email is specifically about a Joint Development Project (JDP).
- Do NOT extract for general meetings, quotations, or unrelated business emails.
- Do NOT guess or fabricate values — return `null` if a field is not explicitly found.
- If it is not a JDP-related email, respond exactly with:
**Not a JDP email**

---

**Email Subject**: {subject}

**Email Body**:
{body}
"""
    try:
        response = model.generate_content(prompt)
        result = response.text.strip()
        if "Not a JDP email" in result:
            return None
        import re, json
        match = re.search(r'```json(.*?)```', result, re.DOTALL)
        json_str = match.group(1).strip() if match else result
        jdp_data = json.loads(json_str)
        return jdp_data
    except Exception as e:
        print(f"[ERROR] Gemini JDP extraction failed: {e}")
        return None


def extract_mpe_structured(subject, body):
    """
    Use Gemini to extract structured Multiple Point Engagement (MPE) data from the email.
    Returns a dict with keys: date, supplier, event, key_takeaway, photos_link, region, material.
    """
    model = genai.GenerativeModel('gemini-1.5-pro')
    prompt = f"""
You are an intelligent assistant extracting structured data from emails.

Extract ONLY if the email is about a Multiple Point Engagement (MPE) event, such as plant visits, technical workshops, supplier events, or multi-party technical engagements. Ignore general meetings, project updates, or quotations.

If the email qualifies, extract the following fields and return them as a valid JSON object inside a markdown code block (```json ... ```):

- **date**: Date of the engagement in format "DD MMM YYYY" (e.g., "15 Dec 2024") (null if not present)
- **supplier**: Name of the supplier (null if not present)
- **event**: Name or description of the event (null if not present)
- **key_takeaway**: A concise one-sentence summary of the key outcome of the engagement (null if not present)
- **photos_link**: A URL to photos if available (null if not present)
- **region**: Region mentioned in the email (e.g., "India", "Europe", "Japan") (null if not present)
- **material**: Name of the material discussed (e.g., Acetic Acid, Carbon Black, Glycerine). If not mentioned, return null

### Instructions:
- Only extract if the email is about a Multiple Point Engagement (MPE) event (e.g., plant visit, technical workshop, supplier event, or multi-party engagement).
- Do NOT extract for general meetings, project updates, or quotations.
- Do NOT guess or fabricate values — return `null` if a field is not explicitly found.
- If it is not an MPE-related email, respond exactly with:
**Not an MPE email**

---

**Email Subject**: {subject}

**Email Body**:
{body}
"""
    try:
        response = model.generate_content(prompt)
        result = response.text.strip()
        if "Not an MPE email" in result:
            return None
        import re, json
        match = re.search(r'```json(.*?)```', result, re.DOTALL)
        json_str = match.group(1).strip() if match else result
        mpe_data = json.loads(json_str)
        return mpe_data
    except Exception as e:
        print(f"[ERROR] Gemini MPE extraction failed: {e}")
        return None
    

def extract_vendor_action_plan_structured(subject, body):
    """
    Use Gemini to extract structured Vendor Wise Action Plan data from the email.
    Returns a dict with keys: open_po, vendor, pending_quantity, schedule, remarks, material, region.
    """
    model = genai.GenerativeModel('gemini-1.5-pro')
    prompt = f"""
You are an intelligent assistant extracting structured data from emails.

Extract ONLY if the email contains a Vendor Wise Action Plan, such as open purchase orders, vendor names, pending quantities, schedules, remarks, material codes, and regions.

If the email qualifies, extract the following fields for each row and return them as a JSON array of objects inside a markdown code block (```json ... ```):

Each object should have:
- **open_po**: Purchase order number (null if not present)
- **vendor**: Vendor name (null if not present)
- **pending_quantity**: Pending quantity as a number (null if not present)
- **schedule**: Scheduled delivery date in ISO format (YYYY-MM-DD) (null if not present)
- **remarks**: Any remarks or comments (null if not present)
- **material**: Name of the material discussed (e.g., Acetic Acid, Carbon Black, Glycerine). If not mentioned, return null
- **region**: Region (null if not present)

### Instructions:
- Only extract if the email contains a Vendor Wise Action Plan or similar table/list.
- Return an array of objects, one for each row.
- Do NOT guess or fabricate values — return `null` if a field is not explicitly found.
- If it is not a Vendor Wise Action Plan email, respond exactly with:
**Not a vendor action plan email**

---

**Email Subject**: {subject}

**Email Body**:
{body}
"""
    try:
        response = model.generate_content(prompt)
        result = response.text.strip()
        if "Not a vendor action plan email" in result:
            return None
        import re, json
        match = re.search(r'```json(.*?)```', result, re.DOTALL)
        json_str = match.group(1).strip() if match else result
        vendor_action_data = json.loads(json_str)
        # If the result is a dict of lists, convert to list of dicts
        if isinstance(vendor_action_data, dict):
            keys = vendor_action_data.keys()
            values = list(vendor_action_data.values())
            vendor_action_data = [
                {k: vendor_action_data[k][i] for k in keys}
                for i in range(len(next(iter(vendor_action_data.values()))))
            ]
        return vendor_action_data
    except Exception as e:
        print(f"[ERROR] Gemini Vendor Action Plan extraction failed: {e}")
        return None


def auto_mail_process():
    max_results = 100
    db_manager = DatabaseManager()
    service = get_gmail_service()
    messages = []
    results = service.users().messages().list(userId='me', maxResults=max_results).execute()
    messages.extend(results.get('messages', []))

    # Optionally, paginate if you want more than max_results
    while 'nextPageToken' in results and len(messages) < max_results:
        results = service.users().messages().list(
            userId='me',
            maxResults=max_results - len(messages),
            pageToken=results['nextPageToken']
        ).execute()
        messages.extend(results.get('messages', []))

    inserted = 0
    for msg in messages:
        msg_data = service.users().messages().get(userId='me', id=msg['id'], format='full').execute()
        internal_date = int(msg_data.get('internalDate', 0)) // 1000
        received_at = datetime.fromtimestamp(internal_date, tz=timezone.utc)

        headers = msg_data['payload']['headers']
        subject = next((h['value'] for h in headers if h['name'] == 'Subject'), '(No Subject)')
        sender = next((h['value'] for h in headers if h['name'] == 'From'), '(Unknown Sender)')
        gmail_id = msg['id']
        body = get_email_body(msg_data['payload'])

        db_manager.insert_email(gmail_id, sender, subject, body, received_at)
        inserted += 1

        mom_data = extract_mom_structured(subject, body)
        if mom_data:
            link_to_mom = f"Email Subject: {subject} \n Email Body: {body}"
            db_manager.insert_mom(
                gmail_id=gmail_id,
                date=mom_data.get("date"),
                supplier=mom_data.get("supplier"),
                link_to_mom=link_to_mom,
                key_takeaway=mom_data.get("key_takeaway"),
                region=mom_data.get("region"),
                material=mom_data.get("material")
            )
            print(f"\n[STRUCTURED MOM DATA]\n{mom_data}\n")
        
        jdp_data = extract_jdp_structured(subject, body)
        if jdp_data:
            link_to_mom = f"Email Subject: {subject} \n Email Body: {body}"
            db_manager.insert_jdp(
                gmail_id=gmail_id,
                supplier=jdp_data.get("supplier"),
                project=jdp_data.get("project"),
                mom_link=link_to_mom,
                key_takeaway=jdp_data.get("key_takeaway"),
                next_action_point=jdp_data.get("next_action_point"),
                responsibility=jdp_data.get("responsibility"),
                region=jdp_data.get("region"),
                material=jdp_data.get("material")
            )
            print(f"\n[STRUCTURED JDP DATA]\n{jdp_data}\n")
        
        mpe_data = extract_mpe_structured(subject, body)
        if mpe_data:
            link_to_mom = f"Email Subject: {subject} \n Email Body: {body}"
            db_manager.insert_mpe(
                gmail_id=gmail_id,
                date=mpe_data.get("date"),
                supplier=mpe_data.get("supplier"),
                event=mpe_data.get("event"),
                mom_link=link_to_mom,
                key_takeaway=mpe_data.get("key_takeaway"),
                photos_link=mpe_data.get("photos_link"),
                region=mpe_data.get("region"),
                material=mpe_data.get("material")
            )
            print(f"\n[STRUCTURED MPE DATA]\n{mpe_data}\n")
        
        vendor_action_data = extract_vendor_action_plan_structured(subject, body)
        if vendor_action_data:
            print(f"\n[STRUCTURED VENDOR ACTION PLAN DATA]\n{vendor_action_data}\n")
            for row in vendor_action_data:
                db_manager.insert_vendor_action_plan(
                    gmail_id=gmail_id,
                    open_po=row.get("open_po"),
                    vendor=row.get("vendor"),
                    pending_quantity=row.get("pending_quantity"),
                    schedule=row.get("schedule"),
                    remarks=row.get("remarks"),
                    material=row.get("material"),
                    region=row.get("region")
                )
    return {"inserted": inserted}



def manual_mail_process(subject, body, image_link=None):
    db_manager = DatabaseManager()
    inserted = 0

    # Generate a unique gmail_id using a hash of subject and body
    hash_input = (subject + body).encode('utf-8')
    gmail_id = hashlib.sha256(hash_input).hexdigest()
    sender = "(Manual Entry)"
    received_at = datetime.now(timezone.utc)

    db_manager.insert_email(gmail_id, sender, subject, body, received_at)
    inserted += 1

    mom_data = extract_mom_structured(subject, body)
    if mom_data:
        link_to_mom = f"Email Subject: {subject} \n Email Body: {body}"
        db_manager.insert_mom(
            gmail_id=gmail_id,
            date=mom_data.get("date"),
            supplier=mom_data.get("supplier"),
            link_to_mom=link_to_mom,
            key_takeaway=mom_data.get("key_takeaway"),
            region=mom_data.get("region"),
            material=mom_data.get("material")
        )
        print(f"\n[STRUCTURED MOM DATA]\n{mom_data}\n")
    
    jdp_data = extract_jdp_structured(subject, body)
    if jdp_data:
        link_to_mom = f"Email Subject: {subject} \n Email Body: {body}"
        db_manager.insert_jdp(
            gmail_id=gmail_id,
            supplier=jdp_data.get("supplier"),
            project=jdp_data.get("project"),
            mom_link=link_to_mom,
            key_takeaway=jdp_data.get("key_takeaway"),
            next_action_point=jdp_data.get("next_action_point"),
            responsibility=jdp_data.get("responsibility"),
            region=jdp_data.get("region"),
            material=jdp_data.get("material")
        )
        print(f"\n[STRUCTURED JDP DATA]\n{jdp_data}\n")

    
    vendor_action_data = extract_vendor_action_plan_structured(subject, body)
    if vendor_action_data:
        print(f"\n[STRUCTURED VENDOR ACTION PLAN DATA]\n{vendor_action_data}\n")
        for row in vendor_action_data:
            db_manager.insert_vendor_action_plan(
                gmail_id=gmail_id,
                open_po=row.get("open_po"),
                vendor=row.get("vendor"),
                pending_quantity=row.get("pending_quantity"),
                schedule=row.get("schedule"),
                remarks=row.get("remarks"),
                material=row.get("material"),
                region=row.get("region")
            )
    
    mpe_data = extract_mpe_structured(subject, body)
    if mpe_data:
        # Use extracted event if present, otherwise use email content
        event_value = mpe_data.get("event")
        if not event_value or str(event_value).strip() == "":
            event_value = f"Email Subject: {subject} \nEmail Body: {body}"

        link_to_mom = f"Email Subject: {subject} \n Email Body: {body}"
        photos_links = []

        if mpe_data.get("photos_link"):
            photos_links.append(str(mpe_data.get("photos_link")).strip())

        if image_link:
            photos_links += [link.strip() for link in image_link.split(",") if link.strip()]

        photos_links = list(dict.fromkeys(photos_links))

        photos_link_str = ",".join(photos_links) if photos_links else None

        db_manager.insert_mpe(
            gmail_id=gmail_id,
            date=mpe_data.get("date"),
            supplier=mpe_data.get("supplier"),
            event=event_value,
            mom_link=link_to_mom,
            key_takeaway=mpe_data.get("key_takeaway"),
            photos_link=photos_link_str,
            region=mpe_data.get("region"),
            material=mpe_data.get("material")
        )
        print(f"\n[STRUCTURED MPE DATA]\n{mpe_data}\n")
    return {"inserted": inserted}


def lambda_handler(event=None, context=None):
    print(f"Lambda handler invoked: event={event}")
    subject = body = None

    # If event['body'] exists, parse it as JSON to get subject and body
    if event and 'body' in event:
        try:
            payload = json.loads(event['body']) if isinstance(event['body'], str) else event['body']
            subject = payload.get('subject')
            body = payload.get('body')
            image_link = payload.get('image_link', None)
        except Exception as e:
            print(f"Failed to parse event body: {e}")

    if subject and body:
        print(f"Processing email with subject: {subject}")
        return manual_mail_process(subject, body, image_link)
    else:
        print("No event data provided, running auto_mail_process")
        return auto_mail_process()

# For local testing
if __name__ == "__main__":
    subject = "Quotation Details for Acetic Acid and Glycerine"
    body = (
        "Hi John,\n"
        "hope this message finds you well. Please find below the quotation "
        "details for the requested chemicals from our vendor, ChemPro "
        "Supplies Pvt. Ltd.\n\n"
        "1. Acetic Acid 500 L @ $2.50/L\n"
        "2. Glycerine 200 kg @ $6.00/kg\n"
    )
    manual_mail_process(subject, body)
