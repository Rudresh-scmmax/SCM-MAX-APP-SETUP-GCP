import boto3

s3 = boto3.client('s3')
bucket_name = 'private-bucket-pdf-scm-v1'

# First PDF details
local_pdf_path_1 = '/Users/alkasingh/Desktop/2.1.pdf'
pdf_key_1 = '2.1.pdf'  # Should match the pdf_key in your DB
row_id_1 = 22 # The id from your quotations table

# Second PDF details
local_pdf_path_2 = '/Users/alkasingh/Desktop/1.1.pdf'
pdf_key_2 = '1.1.pdf'  # Should match the pdf_key in your DB
row_id_2 = 23 # The id from your quotations table

# Upload first PDF
s3.upload_file(
    Filename=local_pdf_path_1,
    Bucket=bucket_name,
    Key=pdf_key_1,
    ExtraArgs={"Metadata": {"rowid": str(row_id_1)}}
)

# Upload second PDF
s3.upload_file(
    Filename=local_pdf_path_2,
    Bucket=bucket_name,
    Key=pdf_key_2,
    ExtraArgs={"Metadata": {"rowid": str(row_id_2)}}
)