FROM public.ecr.aws/lambda/python:3.11

WORKDIR ${LAMBDA_TASK_ROOT}

# Install system dependencies (gcc for psycopg2 / rapidfuzz compilation)
RUN yum update -y && \
    yum install -y gcc gcc-c++ make postgresql-devel postgresql-libs && \
    yum clean all

# Copy requirements first (better caching)
COPY requirements.txt .

# Install python dependencies with retries and higher timeout
RUN pip install --upgrade pip && \
    pip install --no-cache-dir --timeout=120 --retries=5 -r requirements.txt

# Copy app code
COPY . ./

# Python runtime tweaks
ENV PYTHONUNBUFFERED=1
ENV PYTHONDONTWRITEBYTECODE=1

CMD ["Read_mail.lambda_handler"]
