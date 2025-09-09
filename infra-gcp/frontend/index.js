import express from "express";
import path from "path";
import { fileURLToPath } from 'url';
import serverless from "serverless-http";
import mime from 'mime-types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

const binaryMimeTypes = [
	'image/png',
	'image/jpeg',
	'image/gif',
	'image/webp',
	'image/svg+xml',
	'application/pdf',
	'application/octet-stream'
];

// Serve static files from the build directory
app.use(express.static(path.join(__dirname, "build"), {
	index: false,
	setHeaders: (res, filePath) => {
		// Set the correct content type based on file extension
		const contentType = mime.lookup(filePath);
		if (contentType) {
			res.set('Content-Type', contentType);
		}
	}
}));

// Handle all other routes
app.get('*', (req, res) => {
	res.sendFile(path.join(__dirname, "build", "index.html"));
});

// Configure serverless-http with binary support
const serverlessHandler = serverless(app, {
	binary: binaryMimeTypes
});

export const handler = async (event, context) => {
	// Handle binary responses
	const response = await serverlessHandler(event, context);

	// Check if the response content type is in our binary MIME types
	const contentType = response.headers['content-type'];
	if (binaryMimeTypes.includes(contentType)) {
		response.isBase64Encoded = true;
	}

	return response;
};