import { GoogleGenerativeAI } from "@google/generative-ai";

export async function extractTextFromImage(imageBuffer) {
	const maxRetries = 3;
	const retryDelay = 5000; // 5 seconds

	for (let attempt = 1; attempt <= maxRetries; attempt++) {
		try {
			if (!process.env.GEMINI_API_KEY) {
				throw new Error("Gemini API key is not set");
			}

			// Initialize Gemini
			const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
			const model = genAI.getGenerativeModel({
				model: "gemini-1.5-pro",
			});

			// Convert buffer to base64
			const base64Image = imageBuffer.toString("base64");

			const imagePart = {
				inlineData: {
					data: base64Image,
					mimeType: "image/png", // You may want to make this dynamic
				},
			};

			const prompt = {
				text: "Transcribe all text from this image in **markdown** format. Capture every visible word, including small print, headers, footnotes, and tables.",
			};

			const result = await model.generateContent([prompt, imagePart]);
			const response = result.response; // Do NOT await this again
			const text = response.text();     // This is sync

			console.log("Gemini Result:", text);

			return text;
		} catch (error) {
			console.error(`Gemini OCR error (attempt ${attempt}/${maxRetries}):`, error);

			// Only retry for transient errors (network/503)
			if ((error.status === 503 || error.code === "ECONNRESET") && attempt < maxRetries) {
				console.log(`Retrying in ${retryDelay}ms...`);
				await new Promise((resolve) => setTimeout(resolve, retryDelay));
			} else if (attempt === maxRetries) {
				return "Error extracting text from image after multiple attempts.";
			} else {
				throw error;
			}
		}
	}
}
