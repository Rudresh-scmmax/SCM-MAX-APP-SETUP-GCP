openapi: 3.0.0
info:
  title: ${api_name}
  version: 1.0.0
paths:
%{ for route in jsondecode(routes) ~}
  ${route["path"]}:
    x-google-backend:
      address: ${route["function_url"]}
    get:
      security: []
      responses:
        '200':
          description: OK
    post:
      security: []
      responses:
        '200':
          description: OK
%{ endfor ~}
