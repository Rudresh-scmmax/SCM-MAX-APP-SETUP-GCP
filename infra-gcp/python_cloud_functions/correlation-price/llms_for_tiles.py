import google.generativeai as genai
import pandas as pd
import requests
import json

# ---- CONFIGURATION ----

# Your Business API URL
url = "https://fucqmp6epk.execute-api.us-east-1.amazonaws.com/api/v1/core/correlation-material-price"

# Material codes to analyze
params = {
    "material_code": "M037",
    "correlated_material_code": "M036"
}

# Bearer token
token = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJlbWFpbCI6InRlc3RAZ21haWwuY29tIiwidXNlcklkIjo0LCJpYXQiOjE3NDkyMDQ5MjksImV4cCI6MTc0OTgwOTcyOX0.WiVYEbjh53KTTdjwyl1Q9ObcJQMTIovSgF6vc_Cfc3g"

# Gemini API key
gemini_api_key = "AIzaSyCJOaGhkqZxQaWSncSuqFp7uvpfs_5iIxE"

# Call Business API
headers = {"Authorization": f"Bearer {token}"}
response = requests.get(url, params=params, headers=headers)

# Check response
print("Status code:", response.status_code)
response_json = response.json()
print("Response keys:", list(response_json.keys()))

# Check 'data' key
if "data" not in response_json:
    raise ValueError("API did not return 'data' key.")

data = response_json["data"]

# Prepare formatted text for Gemini
full_prompt_text = ""

for material_name, records in data.items():
    df = pd.DataFrame(records)
    df["price"] = df["price"].astype(float)

    # Group by month, compute avg price
    monthly_avg = df.groupby("month")["price"].mean().reset_index()

    # Build text block
    formatted_text = f"Material: {material_name}\n"
    formatted_text += "Month\tAvg Price\n"
    formatted_text += "----------------------\n"
    for _, row in monthly_avg.iterrows():
        formatted_text += f"{row['month']}\t{row['price']:.2f}\n"
    formatted_text += "\n"

    # Add to full prompt text
    full_prompt_text += formatted_text

# Configure Gemini
genai.configure(api_key=gemini_api_key)

#prompt
prompt = f"""
You are an expert in procurement analytics and market trend analysis.

Below is average monthly price data for two materials: the selected material and a correlated material.

Your task:

1. Analyze the data to detect:
    - Seasonal or multi-year cycles
    - Long-term trends (upward, downward, stable)
    - Significant price anomalies or outliers
    - Correlation behavior between the two materials (are their cycles aligned or different?)

2. Write a "Key Takeaways" summary suitable for a procurement dashboard.

Guidelines:

- Write 1 to 3 short sentences.
- Be precise and factual.
- Mention the presence or absence of cycles.
- Comment on current position in the cycle (e.g. nearing peak, bottoming out).
- Highlight any major trends or anomalies.
- Use business-friendly language suitable for procurement and finance users.
- Do not include explanations or extra text — only the final Key Takeaways.

Example:

"~2 year cycle observed; Prices currently trending upward; Correlated material shows lagging behavior."

Here is the data:

{full_prompt_text}

Please provide only the Key Takeaways.
"""

# Run Gemini
model = genai.GenerativeModel("gemini-1.5-pro-latest")
response = model.generate_content(prompt)

# Print result
print("----- KEY TAKEAWAYS -----")
print(response.text)

"""CYCLICAL PATTERN"""

# Import
import google.generativeai as genai
import requests
import json

# Your API endpoint
api_url = "https://fucqmp6epk.execute-api.us-east-1.amazonaws.com/api/v1/core/historical-prices"

# parameters
params = {
    "material_code": "M036",   # You can change this
    "region": "China - Qingdao"          # You can change this
}

# Bearer Token
token = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJlbWFpbCI6InRlc3RAZ21haWwuY29tIiwidXNlcklkIjo0LCJpYXQiOjE3NDkyMDQ5MjksImV4cCI6MTc0OTgwOTcyOX0.WiVYEbjh53KTTdjwyl1Q9ObcJQMTIovSgF6vc_Cfc3g"


# Gemini API key here
genai.configure(api_key="AIzaSyCJOaGhkqZxQaWSncSuqFp7uvpfs_5iIxE")

# 1. Call API
headers = {"Authorization": f"Bearer {token}"}
response = requests.get(api_url, params=params, headers=headers)

print(f"Status code: {response.status_code}")
try:
    data = response.json()["data"]
except:
    print("API did not return 'data' key. Aborting processing.")
    data = []

# 2. Build prompt
if data:
    table_str = "| Month | Price | Region |\n|-------|-------|--------|\n"
    for item in data:
        table_str += f"| {item['month']} | {item['price']} | {item['region']} |\n"

    prompt = f"""
You are an expert commodity market analyst.

Here is historical price data for a material.

Your task is to analyze whether this material shows **any cyclical pattern** (examples: 6-month, 12-month, 24-month, seasonal).

If no clear cycle is visible, explicitly say so.

Also summarize:
- Is the general price trend rising / falling / stable?
- Where is the current position in the cycle? (eg. approaching peak, approaching bottom)
- Are there any unusual spikes or drops?

Write the result as a **Key Takeaway in 1-2 sentences**, suitable for a business dashboard for procurement managers.

Here is the data:

{table_str}

Only output the Key Takeaway. Do not explain your reasoning.
"""

    # 3. Call Gemini
    model = genai.GenerativeModel("gemini-1.5-pro")

    response = model.generate_content(prompt)

    print("----- KEY TAKEAWAY -----")
    print(response.text)
else:
    print("No data to process.")