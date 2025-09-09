FROM public.ecr.aws/lambda/python:3.9

# Set working directory
WORKDIR ${LAMBDA_TASK_ROOT}

# Install system dependencies
RUN yum update -y && \
    yum install -y gcc gcc-c++ make postgresql-devel postgresql-libs && \
    yum clean all

# Copy requirements first to leverage Docker cache
COPY requirements.txt .

# Install Python dependencies with compatible versions
RUN pip install --upgrade pip && \
    pip install --no-cache-dir --only-binary=:all: numpy==1.23.5 && \
    pip install --no-cache-dir --only-binary=:all: tensorflow==2.12.0 && \
    pip install --no-cache-dir --only-binary=:all: -r requirements.txt

# Copy application code
COPY price_forecast.py .
COPY lambda_handler.py .
COPY recomendation_forecast.py .

# Set environment variables
ENV PYTHONUNBUFFERED=1
ENV PYTHONDONTWRITEBYTECODE=1
ENV TF_CPP_MIN_LOG_LEVEL=2

# Set the CMD to your handler
CMD [ "lambda_handler.lambda_handler" ]