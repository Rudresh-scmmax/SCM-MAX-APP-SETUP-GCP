import json
import os
from price_forecast import generate_price_forecast
from recomendation_forecast import generate_procurement_strategy_gemini


def lambda_handler(event, context):
    """
    AWS Lambda handler function for both price forecasting, news insights, and recommendations.
    
    Parameters:
        event (dict): The event dict that contains the parameters sent when the function
                     is invoked. This usually contains the body of the request.
        context (LambdaContext): Runtime information provided by AWS Lambda.
    
    Returns:
        dict: A response object that contains:
            - statusCode (int): HTTP status code
            - headers (dict): Response headers
            - body (str): JSON string containing the response data
    """
    print("=" * 80)
    print("🚀 LAMBDA FUNCTION STARTED")
    print("=" * 80)
    print(f"Request ID: {context.aws_request_id}")
    print(f"Function Name: {context.function_name}")
    print(f"Function Version: {context.function_version}")
    print(f"Memory Limit: {context.memory_limit_in_mb} MB")
    print(f"Remaining Time: {context.get_remaining_time_in_millis()} ms")
    print("=" * 80)
    print("📥 RECEIVED EVENT:")
    print(json.dumps(event, indent=2))
    print("=" * 80)

    # Parse the body - handle both direct event and API Gateway format
    try:
        if "body" in event:
            body = json.loads(event["body"]) if isinstance(event["body"], str) else event["body"]
        else:
            # Direct event format (for Lambda console testing)
            body = event
        print("📋 PARSED BODY:")
        print(json.dumps(body, indent=2))
        print("=" * 80)
    except json.JSONDecodeError as e:
        print("❌ ERROR PARSING BODY:", str(e))
        return {
            "statusCode": 400,
            "headers": {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": "*"
            },
            "body": json.dumps({"error": "Invalid JSON in request body"})
        }

    # Get the action from the request body
    action = body.get("action")
    print(f"🎯 ACTION DETECTED: {action}")
    print("=" * 80)
    
    if not action:
        print("❌ ERROR: Missing 'action' parameter")
        return {
            "statusCode": 400,
            "headers": {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": "*"
            },
            "body": json.dumps({"error": "Missing 'action' parameter in the request"})
        }

    # Route to the appropriate function based on the action
    if action == "forecast":
        print("📊 FORECAST REQUEST DETECTED")
        print("=" * 80)
        # Price forecasting request
        try:
            print("🔄 CALLING generate_price_forecast...")
            result = generate_price_forecast(body)
            print("✅ FORECAST COMPLETED SUCCESSFULLY")
            print("📤 RETURNING RESULT")
            return result
        except Exception as e:
            print(f"❌ ERROR GENERATING FORECAST: {str(e)}")
            print("=" * 80)
            return {
                "statusCode": 500,
                "headers": {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*"
                },
                "body": json.dumps({"error": f"Error generating forecast: {str(e)}"})
            }
    elif action == "recommendation":
        print("💡 RECOMMENDATION REQUEST DETECTED")
        print("=" * 80)
        # Recommendation request
        try:
            # Check if all required parameters are provided
            material = body.get("material")
            region = body.get("region")
            forecast_price = body.get("forecast_price")     

            print(f"📋 PARAMETERS:")
            print(f"   Material: {material}")
            print(f"   Region: {region}")
            print(f"   Forecast Price Length: {len(forecast_price) if forecast_price else 0}")
            print("=" * 80)

            if not material or not forecast_price:
                print("❌ ERROR: Missing required parameters")
                return {
                    "statusCode": 400,
                    "headers": {
                        "Content-Type": "application/json",
                        "Access-Control-Allow-Origin": "*"
                    },
                    "body": json.dumps({"error": "Missing 'material' or 'forecast_price' parameter in the request"})
                }
                
            print("🔄 CALLING generate_procurement_strategy_gemini...")
            result = generate_procurement_strategy_gemini(
                material=material,
                forecast_price=forecast_price,
                verbose=False 
            )
            print("✅ RECOMMENDATION COMPLETED SUCCESSFULLY")
            print("📤 RETURNING RESULT")
            return result
        except Exception as e:
            print(f"❌ ERROR GENERATING RECOMMENDATION: {str(e)}")
            print("=" * 80)
            return {
                "statusCode": 500,
                "headers": {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*"
                },
                "body": json.dumps({"error": f"Error generating recommendation: {str(e)}"})
            }
    else:
        print(f"❌ ERROR: Invalid action '{action}'")
        print("=" * 80)
        return {
            "statusCode": 400,
            "headers": {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": "*"
            },
            "body": json.dumps({"error": f"Invalid action: {action}"})
        }


# Test the lambda_handler function locally
# if __name__ == "__main__":
#     test_event = {
#         "body": json.dumps({
#             "action": "forecast",
#             "material": "Steel",
#             "region": "North America"
#         })
#     }
#     test_context = None  # Mock context if needed
#     response = lambda_handler(test_event, test_context)
#     print("Response:", response)