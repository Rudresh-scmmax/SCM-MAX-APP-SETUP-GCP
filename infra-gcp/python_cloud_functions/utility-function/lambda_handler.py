import json
import os
import cyclical_pattern
import correlation_value
import porters_analysis
import negotiation_avoids
import demand_supply_summary

def lambda_handler(event, context):
    """
    AWS Lambda handler for processing requests related to cyclical patterns, correlation values, and negotiation analysis.

    Expected event structure:
    {
        "action": "cyclical_pattern" or "correlation" or "porters_analysis" or "negotiation_avoids",
        "material_code": "M036",
        "region": "China - Qingdao"
    }
    or
    {
        "action": "correlation_value",
        "material_codes": ["M037", "M036"]
    }
    or
    {
        "action": "negotiation_avoids",
        "vendor": "Supplier Name",
        "date": "2024-01-15",
        "material_code": "M036",
        "signals": {
            "objective": "Cost reduction",
            "market_info": "Market conditions",
            "inventory_hint": "Low inventory"
        }
    }
    """

    # Parse body if present (API Gateway), else use event directly
    if "body" in event:
        body = json.loads(event.get("body", "{}"))
    else:
        body = event

    action = body.get("action")

    if action == "cyclical_pattern":
        # Cyclical pattern request
        try:
            material_code = body.get("material_code")
            region = body.get("region")

            if not material_code or not region:
                return {
                    "statusCode": 400,
                    "headers": {
                        "Content-Type": "application/json",
                        "Access-Control-Allow-Origin": "*"
                    },
                    "body": json.dumps({"error": "Missing 'material_code' or 'region' parameter in the request"})
                }

            # Pass as event dict to match cyclical_pattern.lambda_handler signature
            cyclical_event = {
                "material_code": material_code,
                "region": region
            }
            result = cyclical_pattern.lambda_handler(cyclical_event, context)
            return {
                "statusCode": 200,
                "headers": {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*"
                },
                "body": json.dumps(result)
            }
        except Exception as e:
            print("Error generating cyclical pattern:", str(e))
            return {
                "statusCode": 500,
                "headers": {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*"
                },
                "body": json.dumps({"error": f"Error generating cyclical pattern: {str(e)}"})
            }

    elif action == "correlation":
        # Correlation value request
        try:
            # Accept either a single material_code or a list of material_codes
            material_codes = body.get("material_codes")
            material_code = body.get("material_code")

            if material_codes and isinstance(material_codes, list) and len(material_codes) >= 2:
                corr_event = {"material_codes": material_codes}
            elif material_code:
                corr_event = {"material_codes": [material_code]}
            else:
                return {
                    "statusCode": 400,
                    "headers": {
                        "Content-Type": "application/json",
                        "Access-Control-Allow-Origin": "*"
                    },
                    "body": json.dumps({"error": "Missing 'material_codes' (array) or 'material_code' parameter in the request"})
                }

            result = correlation_value.lambda_handler(corr_event, context)
            return {
                "statusCode": 200,
                "headers": {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*"
                },
                "body": json.dumps(result)
            }
        except Exception as e:
            print("Error generating correlation value:", str(e))
            return {
                "statusCode": 500,
                "headers": {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*"
                },
                "body": json.dumps({"error": f"Error generating correlation value: {str(e)}"})
            }

    elif action == "porters_analysis":
        # Porter's Five Forces analysis request
        try:
            material_code = body.get("material_code")
            if not material_code:
                return {
                    "statusCode": 400,
                    "headers": {
                        "Content-Type": "application/json",
                        "Access-Control-Allow-Origin": "*"
                    },
                    "body": json.dumps({"error": "Missing 'material_code' parameter in the request"})
                }
            porters_event = {"material_code": material_code}
            result = porters_analysis.lambda_handler(porters_event, context)
            return {
                "statusCode": 200,
                "headers": {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*"
                },
                "body": json.dumps(result)
            }
        except Exception as e:
            print("Error generating porter's analysis:", str(e))
            return {
                "statusCode": 500,
                "headers": {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*"
                },
                "body": json.dumps({"error": f"Error generating porter's analysis: {str(e)}"})
            }

    elif action == "negotiation_avoids":
        # Negotiation avoids analysis request
        try:
            vendor = body.get("vendor")
            date = body.get("date")
            material_code = body.get("material_code", "")
            signals = body.get("signals", {})

            if not vendor or not date:
                return {
                    "statusCode": 400,
                    "headers": {
                        "Content-Type": "application/json",
                        "Access-Control-Allow-Origin": "*"
                    },
                    "body": json.dumps({"error": "Missing 'vendor' or 'date' parameter in the request"})
                }

            negotiation_event = {
                "vendor": vendor,
                "date": date,
                "material_code": material_code,
                "signals": signals
            }
            result = negotiation_avoids.lambda_handler(negotiation_event, context)
            return {
                "statusCode": 200,
                "headers": {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*"
                },
                "body": json.dumps(result)
            }
        except Exception as e:
            print("Error generating negotiation avoids analysis:", str(e))
            return {
                "statusCode": 500,
                "headers": {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*"
                },
                "body": json.dumps({"error": f"Error generating negotiation avoids analysis: {str(e)}"})
            }

    elif action == "demand_supply_summary":
        try:
            result = demand_supply_summary.lambda_handler(event, context)
            return {
                "statusCode": 200,
                "headers": {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*"
                },
                "body": json.dumps(result)
            }
        except Exception as e:
            print("Error generating demand and supply summary:", str(e))
            return {
                "statusCode": 500,
                "headers": {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*"
                },
                "body": json.dumps({"error": f"Error generating demand and supply summary: {str(e)}"})
            }
    else:
        return {
            "statusCode": 400,
            "headers": {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": "*"
            },
            "body": json.dumps({"error": "Invalid or missing 'action' parameter"})
        }