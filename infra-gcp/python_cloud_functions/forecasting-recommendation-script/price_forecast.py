# -*- coding: utf-8 -*-
"""
Price Forecast Model

This module provides functionality for forecasting prices based on historical data
and current market conditions using an LSTM neural network model.
"""

import json
import pandas as pd
import numpy as np
from sklearn.preprocessing import MinMaxScaler, LabelEncoder
from sklearn.metrics import mean_absolute_error
from tensorflow.keras.models import Sequential
from tensorflow.keras.layers import LSTM, Dense, Dropout
from tensorflow.keras.optimizers import Adam
import google.generativeai as genai
import warnings
from datetime import datetime
from dateutil.relativedelta import relativedelta
import os

warnings.filterwarnings('ignore')

def load_historical_data(historical_data=None):
    """
    Load historical data from JSON input.
    
    Parameters:
        historical_data: JSON string or dict containing historical data from material_price_history table
        
    Returns:
        DataFrame containing historical data
    """
    try:
        if historical_data is None:
            # Return empty DataFrame with required columns if no data provided
            return pd.DataFrame({
                'Date': [],
                'Month_Num': [],
                'Year': [],
                'Capacity': [],
                'Utilization': [],
                'Demand_Outlook': [],
                'Supply_Disruption': [],
                'Business_Cycle': [],
                'Price': []
            })
        
        # Parse JSON if it's a string
        if isinstance(historical_data, str):
            historical_data = json.loads(historical_data)
            
        # Convert to DataFrame
        df = pd.DataFrame(historical_data)
        
        # Map the fields from material_price_history to our model's fields
        if 'date' in df.columns:
            df['Date'] = pd.to_datetime(df['date'])
            # Extract month and year from date
            df['Month_Num'] = df['Date'].dt.month
            df['Year'] = df['Date'].dt.year
        
        # Map capacity_utilization to both Capacity and Utilization
        if 'capacity_utilization' in df.columns:
            df['Capacity'] = df['capacity_utilization'].astype(float)
            df['Utilization'] = df['capacity_utilization'].astype(float)
        
        # Map other fields
        if 'demand_outlook' in df.columns:
            df['Demand_Outlook'] = df['demand_outlook']
        
        if 'supply_disruption' in df.columns:
            df['Supply_Disruption'] = df['supply_disruption']
        
        if 'business_cycle' in df.columns:
            df['Business_Cycle'] = df['business_cycle']
        
        if 'price_per_uom' in df.columns:
            df['Price'] = df['price_per_uom'].astype(float)
        
        # Select only the columns we need
        result_df = df[['Date', 'Month_Num', 'Year', 'Capacity', 'Utilization', 
                       'Demand_Outlook', 'Supply_Disruption', 'Business_Cycle', 'Price']]
        
        return result_df
    except Exception as e:
        print(f"Error loading historical data: {str(e)}")
        # Return empty DataFrame with required columns if parsing fails
        return pd.DataFrame({
            'Date': [],
            'Month_Num': [],
            'Year': [],
            'Capacity': [],
            'Utilization': [],
            'Demand_Outlook': [],
            'Supply_Disruption': [],
            'Business_Cycle': [],
            'Price': []
        })


class PriceForecastModel:
    """
    A class for generating price forecasts based on current market conditions using LSTM.
    """
    
    def __init__(self, model_path=None, historical_data=None, api_key=None):
        """
        Initialize the PriceForecastModel with LSTM architecture.
        
        Parameters:
            model_path: Path to the saved model file (not used for LSTM)
            historical_data: Optional JSON string or dict containing historical data
            api_key: Optional Gemini API key for LLM analysis
        """
        self.historical_data = load_historical_data(historical_data)
        self.time_steps = 12  # Use 12 months of history for LSTM (reduced from 24)
        self.price_scaler = MinMaxScaler(feature_range=(0, 1))
        self.feature_scaler = MinMaxScaler(feature_range=(0, 1))
        self.label_encoders = {}
        self.lstm_model = None
        
        # Initialize LLM if API key provided (from parameter or environment)
        api_key_to_use = api_key or os.environ.get('GEMINI_API_KEY')
        if api_key_to_use:
            try:
                genai.configure(api_key=api_key_to_use)
                self.llm_model = genai.GenerativeModel('gemini-1.5-flash')
            except Exception as e:
                print(f"Warning: Could not initialize LLM: {e}")
                self.llm_model = None
        else:
            self.llm_model = None
            
        # If we have historical data, train the model
        if not self.historical_data.empty:
            try:
                self._train_model()
            except Exception as e:
                print(f"Warning: Model training failed during initialization: {e}")
                # Continue without trained model - will train on first forecast request

    def encode_categorical_features(self, df):
        """Encode categorical features for LSTM"""
        df_encoded = df.copy()

        # Encode Supply Disruption
        if 'Supply_Disruption' in df_encoded.columns:
            df_encoded['Supply_Disruption'] = df_encoded['Supply_Disruption'].fillna('Unknown')

            if 'Supply_Disruption' not in self.label_encoders:
                self.label_encoders['Supply_Disruption'] = LabelEncoder()
                df_encoded['Supply_Disruption_encoded'] = self.label_encoders['Supply_Disruption'].fit_transform(df_encoded['Supply_Disruption'])
            else:
                unique_vals = self.label_encoders['Supply_Disruption'].classes_
                df_encoded['Supply_Disruption'] = df_encoded['Supply_Disruption'].apply(
                    lambda x: x if x in unique_vals else 'Unknown'
                )
                df_encoded['Supply_Disruption_encoded'] = self.label_encoders['Supply_Disruption'].transform(df_encoded['Supply_Disruption'])

        return df_encoded

    def create_sequences(self, data, time_steps=12):
        """Create sequences for LSTM training"""
        X, y = [], []

        for i in range(len(data) - time_steps):
            X.append(data[i:(i + time_steps), :])
            y.append(data[i + time_steps, 0])  # Predict only the price (first column)

        return np.array(X), np.array(y)

    def build_lstm_model(self, time_steps, n_features):
        """Build LSTM model"""
        model = Sequential()

        # LSTM layers
        model.add(LSTM(64, return_sequences=True, input_shape=(time_steps, n_features)))
        model.add(Dropout(0.2))
        model.add(LSTM(32, return_sequences=False))
        model.add(Dropout(0.2))

        # Dense layers
        model.add(Dense(25))
        model.add(Dense(1))

        model.compile(optimizer=Adam(learning_rate=0.001), loss='mse', metrics=['mae'])
        return model

    def prepare_lstm_data(self, df):
        """Prepare data for LSTM training"""
        # Encode categorical features
        df_encoded = self.encode_categorical_features(df)

        # Start with Price (always available)
        feature_cols = ['Price']

        # Only add other features if they have valid data (not all null)
        if 'Supply_Disruption_encoded' in df_encoded.columns and not df_encoded['Supply_Disruption_encoded'].isnull().all():
            feature_cols.append('Supply_Disruption_encoded')
        
        if 'Capacity' in df_encoded.columns and not df_encoded['Capacity'].isnull().all():
            feature_cols.append('Capacity')
        
        if 'Utilization' in df_encoded.columns and not df_encoded['Utilization'].isnull().all():
            feature_cols.append('Utilization')

        print(f"LSTM Features used: {feature_cols}")

        # Create feature matrix
        features_df = df_encoded[feature_cols].copy()

        # Fill any remaining NaN values with 0 or forward fill
        features_df = features_df.fillna(0)

        # Scale the features
        features_scaled = self.feature_scaler.fit_transform(features_df.values)

        return df_encoded, features_scaled, feature_cols

    def _train_model(self):
        """Train the LSTM model using historical data."""
        try:
            print("Preparing data for LSTM training...")
            
            # Prepare data with specified features
            df_processed, features_scaled, feature_cols = self.prepare_lstm_data(self.historical_data)

            print(f"Feature matrix shape: {features_scaled.shape}")
            print(f"Features: {feature_cols}")

            # Create sequences
            X, y = self.create_sequences(features_scaled, self.time_steps)

            print(f"Sequence shape: X={X.shape}, y={y.shape}")

            # Check if we have enough sequences
            if len(X) < 2:
                print(f"Error: Insufficient data for training. Need at least {self.time_steps + 2} data points, got {len(features_scaled)}")
                return

            # Split data
            train_size = int(len(X) * 0.8)
            X_train, X_val = X[:train_size], X[train_size:]
            y_train, y_val = y[:train_size], y[train_size:]

            print(f"Training sequences: {len(X_train)}")
            print(f"Validation sequences: {len(X_val)}")

            # Build model
            n_features = X.shape[2]
            self.lstm_model = self.build_lstm_model(self.time_steps, n_features)

            print(f"LSTM Model built with {n_features} features")

            # Train model
            print("Training LSTM model...")
            self.lstm_model.fit(
                X_train, y_train,
                epochs=20,  # Reduced from 50 to 20 for faster training
                batch_size=32,  # Increased batch size for faster training
                validation_data=(X_val, y_val),
                verbose=0,  # Reduced verbosity
                shuffle=False
            )

            # Evaluate model
            train_pred = self.lstm_model.predict(X_train)
            val_pred = self.lstm_model.predict(X_val)

            # Inverse transform predictions for evaluation
            train_pred_full = np.zeros((len(train_pred), len(feature_cols)))
            val_pred_full = np.zeros((len(val_pred), len(feature_cols)))
            y_train_full = np.zeros((len(y_train), len(feature_cols)))
            y_val_full = np.zeros((len(y_val), len(feature_cols)))

            train_pred_full[:, 0] = train_pred.flatten()
            val_pred_full[:, 0] = val_pred.flatten()
            y_train_full[:, 0] = y_train
            y_val_full[:, 0] = y_val

            train_pred_inv = self.feature_scaler.inverse_transform(train_pred_full)[:, 0]
            val_pred_inv = self.feature_scaler.inverse_transform(val_pred_full)[:, 0]
            y_train_inv = self.feature_scaler.inverse_transform(y_train_full)[:, 0]
            y_val_inv = self.feature_scaler.inverse_transform(y_val_full)[:, 0]

            train_mae = mean_absolute_error(y_train_inv, train_pred_inv)
            val_mae = mean_absolute_error(y_val_inv, val_pred_inv)

            print(f"Training MAE: ${train_mae:.2f}")
            print(f"Validation MAE: ${val_mae:.2f}")
            
        except Exception as e:
            print(f"Error training LSTM model: {str(e)}")

    def forecast_future_lstm(self, steps=24):
        """Generate future forecasts using trained LSTM"""
        try:
            if self.lstm_model is None:
                print("Error: LSTM model not trained")
                return []
                
            df_processed, features_scaled, feature_cols = self.prepare_lstm_data(self.historical_data)
            
            print(f"Features scaled shape: {features_scaled.shape}")
            print(f"Time steps: {self.time_steps}")

            # Check if we have enough data
            if len(features_scaled) < self.time_steps:
                print(f"Error: Insufficient data for prediction. Need at least {self.time_steps} data points, got {len(features_scaled)}")
                return []

            # Get last sequence for prediction
            last_sequence = features_scaled[-self.time_steps:]
            print(f"Last sequence shape: {last_sequence.shape}")

            # Generate forecasts
            future_predictions = []
            current_sequence = last_sequence.copy()

            for step in range(steps):
                try:
                    # Reshape for prediction
                    current_sequence_reshaped = current_sequence.reshape(1, self.time_steps, -1)

                    # Predict next value (only price)
                    next_pred_scaled = self.lstm_model.predict(current_sequence_reshaped, verbose=0)[0, 0]

                    # Create next feature vector
                    next_features = current_sequence[-1].copy()
                    next_features[0] = next_pred_scaled  # Update price

                    future_predictions.append(next_pred_scaled)

                    # Update sequence for next prediction
                    current_sequence = np.vstack([current_sequence[1:], next_features])
                except Exception as e:
                    print(f"Error in prediction step {step}: {e}")
                    return []

            print(f"Generated {len(future_predictions)} predictions")

            # Inverse transform predictions
            future_predictions_full = np.zeros((len(future_predictions), len(feature_cols)))
            for i, pred in enumerate(future_predictions):
                future_predictions_full[i, 0] = pred
                # Use last known values for other features
                future_predictions_full[i, 1:] = features_scaled[-1, 1:]

            future_predictions_inv = self.feature_scaler.inverse_transform(future_predictions_full)[:, 0]
            
            print(f"Final predictions shape: {future_predictions_inv.shape}")
            return future_predictions_inv
            
        except Exception as e:
            print(f"Error in forecast_future_lstm: {e}")
            return []

    def llm_market_analysis(self, demand_factors, supply_factors, news_highlight, current_price):
        """Use Gemini LLM for market analysis"""
        
        if not self.llm_model:
            return 0.0, "LLM not available - no API key provided"

        prompt = f"""
You are an expert market analyst. Analyze the following information and provide your assessment:

CURRENT MARKET DATA:
- Current Price: ${current_price:.2f} per UOM

FACTORS INFLUENCING DEMAND:
{demand_factors if demand_factors and not pd.isna(demand_factors) and str(demand_factors).strip() else "No demand factors reported"}

FACTORS INFLUENCING SUPPLY:
{supply_factors if supply_factors and not pd.isna(supply_factors) and str(supply_factors).strip() else "No supply factors reported"}

NEWS HIGHLIGHT:
{news_highlight if news_highlight and not pd.isna(news_highlight) and str(news_highlight).strip() else "No news reported"}

Based on the above information, provide:

1. A sentiment score from -1.0 (very bearish) to +1.0 (very bullish) for prices
2. Your reasoning based on the provided information

Please respond in this exact format:
SENTIMENT_SCORE: [number between -1.0 and 1.0]
REASONING: [2-3 sentences explaining your analysis]
"""

        try:
            response = self.llm_model.generate_content(prompt)
            response_text = response.text

            # Parse the response
            sentiment_score = 0.0
            reasoning = "LLM analysis not available"

            lines = response_text.split('\n')
            for line in lines:
                if line.startswith('SENTIMENT_SCORE:'):
                    try:
                        sentiment_score = float(line.split(':')[1].strip())
                        sentiment_score = np.clip(sentiment_score, -1.0, 1.0)
                    except:
                        sentiment_score = 0.0
                elif line.startswith('REASONING:'):
                    reasoning = line.split(':', 1)[1].strip()

            # Convert sentiment to price adjustment factor (-10% to +10%)
            adjustment_factor = sentiment_score * 0.10

            return adjustment_factor, reasoning

        except Exception as e:
            print(f"LLM Analysis Error: {e}")
            return 0.0, "LLM analysis unavailable due to API error"

    def predict_next_24_months(self, current_date=None, capacity=None, utilization=None, 
                              demand_outlook=None, supply_disruption=None, business_cycle=None):
        """
        Generate 24-month price forecast using LSTM + LLM analysis.
        
        Parameters:
            current_date (datetime): The reference date for forecast
            capacity (float): Current capacity value
            utilization (float): Current utilization value
            demand_outlook (str): Current demand outlook ('Low', 'Medium', 'High')
            supply_disruption (str): Current supply status ('YES', 'NO')
            business_cycle (str): Current business cycle ('Stable', 'Growth', 'Peak', 'Decline')
            
        Returns:
            DataFrame with dates and forecasted prices
        """
        if current_date is None:
            current_date = datetime.now()
        
        # Generate base LSTM forecast
        try:
            base_predictions = self.forecast_future_lstm(24)
            print(f"LSTM forecast generated: {len(base_predictions)} predictions")
        except Exception as e:
            print(f"Error generating LSTM forecast: {e}")
            return pd.DataFrame({
                'Date': [],
                'Forecast_Price': []
            })
        
        if len(base_predictions) == 0:
            print("Error: Could not generate LSTM forecast - empty predictions")
            print("Attempting fallback forecast...")
            
            # Fallback: Use simple linear trend based on historical data
            if not self.historical_data.empty and len(self.historical_data) >= 3:
                try:
                    # Calculate simple trend from last 3 data points
                    recent_prices = self.historical_data['Price'].tail(3).values
                    if len(recent_prices) >= 2:
                        # Simple linear trend
                        trend = (recent_prices[-1] - recent_prices[0]) / (len(recent_prices) - 1)
                        base_price = recent_prices[-1]
                        
                        fallback_predictions = []
                        for i in range(24):
                            predicted_price = base_price + (trend * (i + 1))
                            fallback_predictions.append(max(predicted_price, 0))  # Ensure non-negative
                        
                        print(f"Fallback forecast generated with {len(fallback_predictions)} predictions")
                        base_predictions = np.array(fallback_predictions)
                    else:
                        return pd.DataFrame({
                            'Date': [],
                            'Forecast_Price': []
                        })
                except Exception as e:
                    print(f"Fallback forecast failed: {e}")
                    return pd.DataFrame({
                        'Date': [],
                        'Forecast_Price': []
                    })
            else:
                return pd.DataFrame({
                    'Date': [],
                    'Forecast_Price': []
                })
        
        # Get latest market conditions for LLM analysis
        if not self.historical_data.empty:
            latest_data = self.historical_data.iloc[-1]
            current_price = latest_data['Price']
            
            # Extract factors for LLM analysis
            demand_factors = latest_data.get('Demand_Outlook', '')
            supply_factors = latest_data.get('Supply_Disruption', '')
            news_highlight = "No news data available"  # You can extend this
            
            # LLM analysis
            llm_impact, llm_reasoning = self.llm_market_analysis(
                demand_factors, supply_factors, news_highlight, current_price
            )
            
            # Apply LLM adjustment
            llm_adjusted_predictions = base_predictions * (1 + llm_impact)
            
            print(f"LLM Analysis: {llm_reasoning}")
            print(f"LLM Adjustment: {llm_impact:.1%}")
        else:
            llm_adjusted_predictions = base_predictions
            print("No historical data available for LLM analysis")
        
        # Create forecast dates
        forecast_dates = []
        for i in range(1, 25):
            next_date = current_date + relativedelta(months=i)
            forecast_dates.append(next_date)
        
        # Ensure we have the right number of predictions
        if len(llm_adjusted_predictions) != 24:
            print(f"Warning: Expected 24 predictions, got {len(llm_adjusted_predictions)}")
            # Pad or truncate if necessary
            if len(llm_adjusted_predictions) < 24:
                # Pad with the last prediction
                last_pred = llm_adjusted_predictions[-1] if len(llm_adjusted_predictions) > 0 else 0
                llm_adjusted_predictions = np.append(llm_adjusted_predictions, [last_pred] * (24 - len(llm_adjusted_predictions)))
            else:
                # Truncate to 24
                llm_adjusted_predictions = llm_adjusted_predictions[:24]
        
        forecast_df = pd.DataFrame({
            'Date': forecast_dates,
            'Forecast_Price': llm_adjusted_predictions
        })
        
        print(f"Created forecast DataFrame with shape: {forecast_df.shape}")
        return forecast_df


def generate_price_forecast(request_data):
    """
    Generate a price forecast for the next 24 months using LSTM + LLM.
    
    Parameters:
        request_data: Dictionary containing forecast parameters
        
    Returns:
        Dictionary with forecast results in the format:
        {
            "statusCode": 200,
            "headers": {...},
            "body": [
                {"date": "YYYY-MM-DD", "forecast_price": price},
                ...
            ]
        }
    """
    try:
        print("=" * 80)
        print("🔮 GENERATE_PRICE_FORECAST STARTED")
        print("=" * 80)
        
        # Extract parameters from request
        current_date = datetime.strptime(request_data.get("current_date", datetime.now().strftime("%Y-%m-%d")), "%Y-%m-%d")
        capacity = request_data.get("capacity")
        utilization = request_data.get("utilization")
        demand_outlook = request_data.get("demand_outlook")
        supply_disruption = request_data.get("supply_disruption")
        business_cycle = request_data.get("business_cycle")
        historical_data = request_data.get("historical_data")
        api_key = request_data.get("api_key")  # Optional Gemini API key
        
        print(f"📋 PARAMETERS:")
        print(f"   Current Date: {current_date}")
        print(f"   Capacity: {capacity}")
        print(f"   Utilization: {utilization}")
        print(f"   Demand Outlook: {demand_outlook}")
        print(f"   Supply Disruption: {supply_disruption}")
        print(f"   Business Cycle: {business_cycle}")
        print(f"   Historical Data Points: {len(historical_data) if historical_data else 0}")
        print(f"   API Key Provided: {'Yes' if api_key else 'No'}")
        print("=" * 80)
        
        print("🏗️ CREATING PRICE FORECAST MODEL...")
        # Create model with historical data
        model = PriceForecastModel(historical_data=historical_data, api_key=api_key)
        
        print("🔮 GENERATING 24-MONTH FORECAST...")
        # Generate forecast
        forecast = model.predict_next_24_months(
            current_date=current_date,
            capacity=capacity,
            utilization=utilization,
            demand_outlook=demand_outlook,
            supply_disruption=supply_disruption,
            business_cycle=business_cycle
        )
        
        print(f"✅ FORECAST GENERATED:")
        print(f"   Forecast Points: {len(forecast['Date'])}")
        print(f"   Forecast DataFrame columns: {forecast.columns.tolist()}")
        print(f"   Forecast DataFrame shape: {forecast.shape}")
        
        # Check if forecast data is valid
        if forecast.empty:
            raise ValueError("Forecast DataFrame is empty")
        
        if len(forecast['Date']) == 0:
            raise ValueError("No forecast dates generated")
        
        if len(forecast['Forecast_Price']) == 0:
            raise ValueError("No forecast prices generated")
        
        # Use positional indexing to safely access the first and last dates
        print(f"   Date Range: {forecast['Date'].iloc[0]} to {forecast['Date'].iloc[-1]}")
        print(f"   Price Range: ${min(forecast['Forecast_Price']):.2f} to ${max(forecast['Forecast_Price']):.2f}")
        print("=" * 80)
        
        print("📊 CONVERTING TO RESPONSE FORMAT...")
        
        # Debug: Print first few forecast entries
        print(f"   First 3 forecast entries:")
        for i in range(min(3, len(forecast))):
            print(f"     Date: {forecast['Date'].iloc[i]}, Price: {forecast['Forecast_Price'].iloc[i]}")
        
        # Convert forecast to the requested format with better error handling
        forecast_result = []
        for i in range(len(forecast)):
            try:
                date = forecast['Date'].iloc[i]
                price = forecast['Forecast_Price'].iloc[i]
                
                # Ensure date is datetime and price is numeric
                if pd.isna(date) or pd.isna(price):
                    print(f"   Warning: Skipping entry {i} due to NaN values")
                    continue
                    
                forecast_result.append({
                    "date": date.strftime("%Y-%m-%d"),
                    "forecast_price": float(price)
                })
            except Exception as e:
                print(f"   Error processing forecast entry {i}: {e}")
                continue
        
        if not forecast_result:
            raise ValueError("No valid forecast entries could be processed")
        
        print(f"✅ FORECAST COMPLETED SUCCESSFULLY - {len(forecast_result)} entries")
        print("=" * 80)
        
        # Validate the response format
        try:
            json.dumps(forecast_result)  # Test JSON serialization
        except Exception as e:
            print(f"Error serializing forecast result: {e}")
            raise ValueError(f"Invalid forecast result format: {e}")
        
        return {
            "statusCode": 200,
            "headers": {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": "*"
            },
            "body": json.dumps(forecast_result)
        }
        
    except Exception as e:
        print(f"❌ ERROR IN PRICE FORECASTING: {str(e)}")
        print("=" * 80)
        return {
            "statusCode": 500,
            "headers": {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": "*"
            },
            "body": json.dumps({"error": f"Error in price forecasting: {str(e)}"})
        }


# Example JSON structure for historical data from material_price_history table
EXAMPLE_HISTORICAL_DATA = [
    {
        "id": 29,
        "material_code": "M0003",
        "date": "2025-02-01",
        "price_per_uom": "620",
        "currency": "USD",
        "region": "Asia SE",
        "frequency": "Monthly",
        "capacity_utilization": "87",
        "conversion_spread": "190.00",
        "demand_outlook": "High",
        "supply_disruption": "NO",
        "business_cycle": "Growth",
        "news_highlight": "Post-Q1 industrial demand increase"
    },
    {
        "id": 30,
        "material_code": "M0003",
        "date": "2025-03-01",
        "price_per_uom": "630",
        "currency": "USD",
        "region": "Asia SE",
        "frequency": "Monthly",
        "capacity_utilization": "89",
        "conversion_spread": "195.50",
        "demand_outlook": "High",
        "supply_disruption": "NO",
        "business_cycle": "Peak",
        "news_highlight": "Summer production ramp-up"
    },
    {
        "id": 31,
        "material_code": "M0003",
        "date": "2025-04-01",
        "price_per_uom": "625",
        "currency": "USD",
        "region": "Asia SE",
        "frequency": "Monthly",
        "capacity_utilization": "85",
        "conversion_spread": "192.75",
        "demand_outlook": "Medium",
        "supply_disruption": "NO",
        "business_cycle": "Stable",
        "news_highlight": "Supply chain disruptions due to monsoon"
    }
]

# Example request body
EXAMPLE_REQUEST_BODY = {
    "current_date": "2025-04-01",
    "capacity": 83,
    "utilization": 83,
    "demand_outlook": "High",
    "supply_disruption": "NO",
    "business_cycle": "Stable",
    "historical_data": EXAMPLE_HISTORICAL_DATA,
    "api_key": "your_gemini_api_key_here"  # Optional
}


# For local testing
# if __name__ == "__main__":
#     # Example event for local testing
#     test_event = {
#         "body": json.dumps(EXAMPLE_REQUEST_BODY)
#     }
    
#     # Parse the body
#     body = json.loads(test_event["body"])
    
#     # Generate forecast
#     result = generate_price_forecast(body)
#     print(json.dumps(result, indent=2)) 