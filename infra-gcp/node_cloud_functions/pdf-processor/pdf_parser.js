import { pdf } from "pdf-to-img";
import sharp from "sharp";



// Function to split an image in half horizontally
async function splitImageHorizontally(buffer) {
	try {
		const image = sharp(buffer);
		const metadata = await image.metadata();

		console.log("Image metadata:", metadata);

		// Ensure we have valid dimensions
		if (!metadata.width || !metadata.height) {
			throw new Error("Could not determine image dimensions");
		}

		// Calculate the top and bottom half dimensions
		const height = metadata.height;
		const width = metadata.width;
		const halfHeight = Math.floor(height / 2);

		// Ensure dimensions are positive and within bounds
		if (width <= 0 || height <= 0 || halfHeight <= 0) {
			throw new Error("Invalid image dimensions");
		}

		// Extract top half
		const topHalf = await image
			.clone()
			.extract({
				left: 0,
				top: 0,
				width,
				height: halfHeight
			})
			.toBuffer();

		// Extract bottom half
		const bottomHalf = await image
			.clone()
			.extract({
				left: 0,
				top: halfHeight,
				width,
				height: height - halfHeight
			})
			.toBuffer();

		return { topHalf, bottomHalf };
	} catch (error) {
		console.error("Error splitting image:", error);
		// Return the original buffer if splitting fails
		return {
			topHalf: buffer,
			bottomHalf: null
		};
	}
}


export async function readPdf(arrayBuffer) {
	try {
		let text = '';

		// Convert ArrayBuffer to Buffer if needed
		const buffer = Buffer.isBuffer(arrayBuffer) ? arrayBuffer : Buffer.from(arrayBuffer);

		const document = await pdf(buffer, { scale: 3 });
		const pageCount = document.length;
		for (let i = 1; i <= Math.min(pageCount, 4); i++) {
			const pageBuffer = await document.getPage(i);

			// Validate the page buffer
			if (!pageBuffer || pageBuffer.length === 0) {
				console.log("Empty page buffer, skipping");
				continue;
			}


			try {
				// First try to process the buffer directly with Sharp to verify it's valid
				await sharp(pageBuffer).metadata();

				const { topHalf, bottomHalf } = await splitImageHorizontally(pageBuffer);

				if (topHalf) {
					//await fs.writeFile("page_top.png", topHalf);
					console.log("Processing top half...");
					text += await readImage(topHalf);
					text += "\n\n"; // Add separation between sections
				}


				if (bottomHalf) {
					//await fs.writeFile("page_bottom.png", bottomHalf);
					console.log("Processing bottom half...");
					text += await readImage(bottomHalf);
					text += "\n\n"; // Add separation between sections
				}
			} catch (error) {
				console.error("Error processing page:", error);
			}
		}

		return text;
	} catch (error) {
		console.error("Error in readPdf function:", error);
		throw error;
	}
}

// load pdf from temp.pdf and extract text
/*
(async () => {
	try {

		const pdfBuffer = await fs.readFile("C:/Users/Rahel/Downloads/Butanediol (Asia-Pacific) 14 Mar 2017.pdf");
		const result = await readPdf(pdfBuffer);
		console.log(result);
	} catch (error) {
		console.error("Error in main function:", error);
	}
})();*/