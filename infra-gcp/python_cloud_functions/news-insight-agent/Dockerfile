FROM public.ecr.aws/lambda/python:3.11

WORKDIR ${LAMBDA_TASK_ROOT}

# Install system dependencies
RUN yum update -y && \
    yum install -y gcc gcc-c++ make postgresql-devel postgresql-libs && \
    yum clean all

# Copy requirements first for better caching
COPY requirements.txt .

# Install Python packages with platform-specific options
RUN pip install --upgrade pip && \
    pip install --no-cache-dir numpy==1.24.3 && \
    pip install --no-cache-dir -r requirements.txt && \
    pip install --no-cache-dir pandas==2.0.3

# Copy all agent code
# COPY news_insight_agent.py .
# COPY supplier_tracking_agent.py .
COPY extract_market_intelligence.py .
COPY lambda_function.py .

ENV PYTHONUNBUFFERED=1
ENV PYTHONDONTWRITEBYTECODE=1

CMD [ "lambda_function.lambda_handler" ]