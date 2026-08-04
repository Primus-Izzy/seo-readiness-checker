# Quick Start Guide

Get the SEO Readiness Checker running in 3 simple steps!

## Step 1: Install Dependencies

```bash
npm install
```

This will install all dependencies for both frontend and backend.

## Step 2: Start the Application

```bash
npm run dev
```

This starts both the backend API (port 3001) and frontend (port 3000).

## Step 3: Use the Tool

1. Open your browser to http://localhost:3000
2. Enter a website URL (e.g., "https://example.com")
3. Click "Scan"
4. View your comprehensive SEO report!

## What You'll See

- **SEO Score**: Overall score from 0-100
- **Meta Tags Analysis**: Title, description, viewport, etc.
- **Open Graph Tags**: Social media optimization
- **Twitter Cards**: Twitter-specific tags
- **Content Structure**: Heading hierarchy
- **Technical SEO**: HTTPS, schema markup, images
- **Performance**: Load time and page size

## Troubleshooting

**Port already in use?**

Change the port in `backend/.env`:
```
PORT=3002
```

**Dependencies failed to install?**

Make sure you have Node.js >= 18 and npm >= 9:
```bash
node --version
npm --version
```

## Next Steps

- Check out the full README.md for detailed documentation
- Explore the API at http://localhost:3001/health
- Customize the styling in frontend/tailwind.config.js
- Add more SEO checks in backend/src/services/seoScanner.ts

Happy scanning!
