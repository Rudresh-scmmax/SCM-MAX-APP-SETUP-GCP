import os
import numpy as np
import pandas as pd
from datetime import datetime
import re

import google.generativeai as genai


def llm_output(text: str) -> str:
    """
    Fix common formatting issues in Gemini output:
    - Replaces broken words
    - Ensures proper newlines after bullets or headers
    """
    # Remove characters with unintended line breaks (e.g., 'a\nn\nd')
    text = re.sub(r'(?<=\w)\n(?=\w)', '', text)

    # Add a line break after bullet points if missing
    text = re.sub(r'(\*\*.*?\*\*:)', r'\n\1', text)

    # Add spacing after periods if it's smashed into next sentence
    text = re.sub(r'(?<=[a-z])\.(?=[A-Z])', '. ', text)

    return text.strip()



def parse_gemini_response(text: str, material: str) -> dict:
    """
    Extract recommendation and strategies from the Gemini response.
    Assumes the Gemini output uses '**' bold markers.
    """
    cleaned = llm_output(text)

    recommendation_match = re.search(r"\*\*Recommendation:\*\*\s*(.+?)(?:\n|$)", cleaned)
    conservative_match = re.search(r"\*\*Conservative:\*\*\s*(.+?)(?=\n\*\*|$)", cleaned, re.DOTALL)
    balanced_match = re.search(r"\*\*Balanced:\*\*\s*(.+?)(?=\n\*\*|$)", cleaned, re.DOTALL)
    aggressive_match = re.search(r"\*\*Aggressive:\*\*\s*(.+?)(?=\n\*\*|$)", cleaned, re.DOTALL)

    return {
        "material": material,
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "recommendation": recommendation_match.group(1).strip() if recommendation_match else "",
        "strategies": {
            "conservative": conservative_match.group(1).strip() if conservative_match else "",
            "balanced": balanced_match.group(1).strip() if balanced_match else "",
            "aggressive": aggressive_match.group(1).strip() if aggressive_match else ""
        }
    }


def generate_procurement_strategy_gemini(forecast_price, material, verbose=False):
    """
    Analyze forecasted prices and generate a procurement recommendation
    using Gemini's LLM. Time frame is derived from the length of forecast_df.

    If verbose is False, LLM gives only the final strategies with no reasoning.
    """

    time_frame = 24

    forecast_data = {
        "Date": pd.date_range(datetime.now(), periods=24, freq='M'),
        "Forecast_Price": forecast_price
    }
    forecast = pd.DataFrame(forecast_data)
    forecast_df = forecast.head(time_frame)

    forecast_prices = forecast_df['Forecast_Price'].tolist()
    time_frame = len(forecast_prices)

    # Fetch key price features from the forecast
    first = forecast_prices[0]
    last = forecast_prices[-1]
    peak = max(forecast_prices)
    low = min(forecast_prices)
    volatility = np.std(forecast_prices)
    peak_month = forecast_prices.index(peak) + 1
    trend = "rising" if last > first else "falling" if last < first else "flat"

    prices_str = "\n".join([f"Month {i+1}: {p:.2f}" for i, p in enumerate(forecast_prices)])

    if verbose:
        prompt = f"""
        You are an AI assistant for a procurement manager.

        Material: {material}
        Forecast Time Frame: {time_frame} months

        Forecasted Prices:
        {prices_str}

        Summary:

        Start Price: {first:.2f}
        Peak Price: {peak:.2f} in Month {peak_month}
        End Price: {last:.2f}
        Trend: {trend}
        Volatility (standard deviation): {volatility:.2f}

        Please:

        Analyze the forecast step-by-step (trend, volatility, price shifts).
        Provide a clear recommendation for procurement.
        Suggest 3 strategies:
        - Conservative (risk-averse)
        - Balanced (moderate risk)
        - Aggressive (risk-tolerant)

        Use clear, concise, business-friendly language.
        """
    else:
        prompt = f"""
        You are an AI assistant for a procurement manager.

        Material: {material}
        Forecast Time Frame: {time_frame} months

        Forecasted Prices:
        {prices_str}

        Please provide only a short recommendation and 3 strategies:

        - Conservative (risk-averse)
        - Balanced (moderate risk)
        - Aggressive (risk-tolerant)

        Do not explain your reasoning. Only output the strategy block in clear business language.
        """

    # Gemini model call
    GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY")
    genai.configure(api_key="AIzaSyCJOaGhkqZxQaWSncSuqFp7uvpfs_5iIxE")
    model = genai.GenerativeModel("gemini-1.5-flash")
    response = model.generate_content(prompt)

    formatted_output = parse_gemini_response(response.text, material)

    return formatted_output




# if __name__ == "__main__":
#     material = "glycerine"

    # forecast_price = [
    #         615.0, 618.5, 620.0, 617.8, 616.2, 614.0, 610.0, 608.0, 607.0, 609.0,
    #         612.5, 615.0, 617.0, 618.0, 620.5, 621.0, 622.0, 623.0, 624.5, 625.0,
    #         624.0, 622.5, 621.0, 619.0
    #     ]

#     print(generate_procurement_strategy_gemini(
#     forecast_price=forecast_price,
#     material=material,
#     verbose=False 
#     ))

