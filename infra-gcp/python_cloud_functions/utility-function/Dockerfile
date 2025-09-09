FROM public.ecr.aws/lambda/python:3.11

WORKDIR ${LAMBDA_TASK_ROOT}

RUN yum update -y && \
    yum install -y gcc tesseract tesseract-langpack-eng leptonica && \
    yum clean all

RUN pip install --upgrade pip setuptools wheel
# RUN pip install --no-cache-dir PyMuPDF --only-binary=:all:

COPY requirements.txt .

RUN pip install --no-cache-dir -r requirements.txt

COPY . ./

ENV PYTHONUNBUFFERED=1
ENV PYTHONDONTWRITEBYTECODE=1

CMD ["lambda_handler.lambda_handler"]