import express from "express";
import cors from "cors";
import serverless from "serverless-http";
import { authMiddleware } from "auth-sdk";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import pg from 'pg';

const app = express();

// PostgreSQL connection configuration
const pool = new pg.Pool({
	host: process.env.DB_HOST,
	port: process.env.DB_PORT || 5432,
	database: process.env.DB_NAME,
	user: process.env.DB_USER,
	password: process.env.DB_PASSWORD,
	ssl: { rejectUnauthorized: false },
});

app.use(cors());
app.use(express.json());

const PREFIX_PATH = process.env.PREFIX_PATH || '/api/v1/auth';

app.post(`${PREFIX_PATH}/register`, async (req, res) => {
	const { email, password, name } = req.body;

	if (typeof email !== "string" || email.length < 4) {
		return res.status(400).json({
			error: "'email' must be a string and at least 4 chars long"
		});
	}

	if (typeof password !== "string" || password.length < 8) {
		return res.status(400).json({
			error: "'password' must be a string and at least 8 chars long"
		});
	}

	try {
		// Check if user exists
		const userCheck = await pool.query(
			'SELECT * FROM users WHERE email = $1',
			[email]
		);

		if (userCheck.rows.length > 0) {
			return res.status(400).json({ error: "User already exists" });
		}

		const passwordHash = await bcrypt.hash(password, 10);

		// Insert new user
		const result = await pool.query(
			'INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, email',
			[name, email, passwordHash]
		);

		const user = result.rows[0];
		const token = jwt.sign(
			{ email, userId: user.id },
			process.env.SHARED_TOKEN_SECRET,
			{ expiresIn: "1w" }
		);

		res.json({ token, email, userId: user.id });

	} catch (error) {
		console.error(error);
		res.status(500).json({ error: "Could not create user" });
	}
});

app.post(`${PREFIX_PATH}/login`, async (req, res) => {
	const { email, password } = req.body;

	if (!email || !password) {
		return res.status(400).json({ error: "Invalid email or password" });
	}

	try {
		const result = await pool.query(
			'SELECT * FROM users WHERE email = $1',
			[email]
		);

		if (result.rows.length === 0) {
			return res.status(400).json({ error: "Invalid email or password" });
		}

		const user = result.rows[0];
		const isPasswordValid = await bcrypt.compare(password, user.password_hash);

		if (!isPasswordValid) {
			return res.status(400).json({ error: "Invalid email or password" });
		}

		const token = jwt.sign(
			{ email, userId: user.id },
			process.env.SHARED_TOKEN_SECRET,
			{ expiresIn: "1w" }
		);

		res.json({ token, email, userId: user.id });

	} catch (error) {
		console.error(error);
		res.status(500).json({ error: "Could not log in" });
	}
});


app.delete(`${PREFIX_PATH}/users/:userId`, authMiddleware(), async (req, res) => {
	const tokenUserId = req.auth.userId;
	const paramUserId = parseInt(req.params.userId);

	if (tokenUserId !== paramUserId) {
		return res.status(403).json({ error: "Forbidden" });
	}

	try {
		await pool.query('DELETE FROM users WHERE id = $1', [tokenUserId]);
		res.json({});
	} catch (error) {
		console.error(error);
		res.status(500).json({ error: "Could not delete user" });
	}
});

app.get(`${PREFIX_PATH}/users/:userId`, authMiddleware(), async (req, res) => {
	const tokenUserId = req.auth.userId;
	const paramUserId = parseInt(req.params.userId);

	if (tokenUserId !== paramUserId) {
		return res.status(403).json({ error: "Forbidden" });
	}

	try {
		const result = await pool.query(
			'SELECT id, name, email, created_at FROM users WHERE id = $1',
			[tokenUserId]
		);

		if (result.rows.length === 0) {
			return res.status(404).json({ error: "Not Found" });
		}

		res.json(result.rows[0]);
	} catch (error) {
		console.error(error);
		res.status(500).json({ error: "Could not fetch user" });
	}
});

app.post(`${PREFIX_PATH}/forgot-password`, async (req, res) => {
    const { email } = req.body;

    try {
        const result = await pool.query("SELECT id FROM users WHERE email = $1", [email]);

        if (result.rows.length === 0) {
            return res.status(404).json({ error: "User not found" });
        }

        const userId = result.rows[0].id;
        const resetToken = generateToken();
        const resetTokenExpires = new Date(Date.now() + 3600000); // 1 hour expiry

        await pool.query(
            "UPDATE users SET reset_token = $1, reset_token_expires = $2 WHERE id = $3",
            [resetToken, resetTokenExpires, userId]
        );

        const resetLink = `${process.env.FRONTEND_URL}/reset-password/${resetToken}`;

        // await transporter.sendMail({
        //     from: process.env.EMAIL_USER,
        //     to: email,
        //     subject: "Password Reset Request",
        //     html: `<p>Click the link below to reset your password:</p>
        //            <a href="${resetLink}">${resetLink}</a>`,
        // });

        res.json({ message: "Password reset link sent to email" });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Could not process request" });
    }
});

// 2. Reset password (User submits new password)
app.post(`${PREFIX_PATH}/reset-password`, async (req, res) => {
    const { token, newPassword } = req.body;

    if (typeof newPassword !== "string" || newPassword.length < 8) {
        return res.status(400).json({ error: "Password must be at least 8 characters long" });
    }

    try {
        const result = await pool.query(
            "SELECT id FROM users WHERE reset_token = $1 AND reset_token_expires > NOW()",
            [token]
        );

        if (result.rows.length === 0) {
            return res.status(400).json({ error: "Invalid or expired token" });
        }

        const userId = result.rows[0].id;
        const passwordHash = await bcrypt.hash(newPassword, 10);

        await pool.query(
            "UPDATE users SET password_hash = $1, reset_token = NULL, reset_token_expires = NULL WHERE id = $2",
            [passwordHash, userId]
        );

        res.json({ message: "Password has been reset successfully" });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Could not reset password" });
    }
});


app.use((err, req, res, next) => {
	console.error(err);
	if (err.name === "UnauthorizedError") {
		return res.status(401).json({ error: "Invalid token" });
	} else {
		return res.status(500).json({ error: "Internal Server Error" });
	}
});

app.use((req, res, next) => {
	return res.status(404).json({
		error: "Not Found",
	});
});

export const handler = serverless(app);