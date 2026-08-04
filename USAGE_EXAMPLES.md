# Usage Examples

## Starting the Application

### Development Mode (Recommended for Testing)

Start both frontend and backend together:
```bash
npm run dev
```

This will start:
- Backend API: http://localhost:3001
- Frontend UI: http://localhost:3000

### Individual Services

Start only the backend:
```bash
npm run dev:backend
```

Start only the frontend:
```bash
npm run dev:frontend
```

## Using the Web Interface

1. Open your browser to http://localhost:3000
2. You'll see the SEO Readiness Checker interface
3. Enter a website URL (e.g., "https://example.com" or "example.com")
4. Click "Scan"
5. View your comprehensive SEO report with:
   - Overall SEO score (0-100)
   - Meta tags analysis
   - Open Graph tags
   - Twitter Card tags
   - Content structure
   - Technical SEO checks
   - Performance metrics

## Using the API Directly

### Health Check

Check if the API is running:

```bash
curl http://localhost:3001/health
```

Response:
```json
{
  "status": "healthy",
  "timestamp": "2025-12-31T02:36:42.939Z"
}
```

### Scan a Website

Scan any public website:

```bash
curl -X POST http://localhost:3001/api/scan \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com"}'
```

### Using PowerShell (Windows)

```powershell
$body = @{
    url = "https://example.com"
} | ConvertTo-Json

Invoke-RestMethod -Method Post -Uri "http://localhost:3001/api/scan" `
    -ContentType "application/json" -Body $body
```

### Using JavaScript/Fetch

```javascript
async function scanWebsite(url) {
  const response = await fetch('http://localhost:3001/api/scan', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ url }),
  });

  const data = await response.json();
  return data;
}

// Usage
scanWebsite('https://example.com')
  .then(result => console.log(result))
  .catch(error => console.error(error));
```

## Example Websites to Test

Here are some websites you can test to see different SEO scores:

### Well-Optimized Sites
```bash
# Scan a well-optimized site
curl -X POST http://localhost:3001/api/scan \
  -H "Content-Type: application/json" \
  -d '{"url":"https://github.com"}'
```

### Basic Sites
```bash
# Scan a basic site
curl -X POST http://localhost:3001/api/scan \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com"}'
```

### Your Own Website
```bash
# Scan your own website
curl -X POST http://localhost:3001/api/scan \
  -H "Content-Type: application/json" \
  -d '{"url":"https://yourwebsite.com"}'
```

## Understanding the Results

### SEO Score Ranges

- **80-100 (Green)**: Excellent - Your site is well-optimized
- **60-79 (Yellow)**: Good - Some improvements needed
- **0-59 (Red)**: Needs Work - Several issues to address

### Status Indicators

- **✓ PASS (Green)**: Element is present and optimized
- **⚠ WARNING (Yellow)**: Element exists but could be improved
- **✗ FAIL (Red)**: Element is missing or has critical issues

### What Gets Checked

1. **Basic Meta Tags**
   - Page title (30-60 characters recommended)
   - Meta description (120-160 characters recommended)
   - Viewport (mobile-friendly)
   - Canonical URL
   - Robots directives

2. **Social Media Tags**
   - Open Graph (Facebook, LinkedIn)
   - Twitter Cards

3. **Content**
   - H1 tag presence and uniqueness
   - Heading hierarchy (H1-H6)

4. **Technical**
   - HTTPS security
   - Structured data (Schema.org)
   - Image alt attributes

5. **Performance**
   - Page load time
   - Page size

## Troubleshooting

### Error: Connection Refused

If you get a connection error, make sure the backend is running:
```bash
npm run dev:backend
```

### Error: Invalid URL Format

The URL must be a valid format. Examples:
- ✓ https://example.com
- ✓ http://example.com
- ✓ example.com
- ✗ just-text
- ✗ example

### Error: Rate Limit Exceeded

The API limits requests to 100 per 15 minutes per IP. Wait a few minutes and try again.

### Error: Failed to Fetch

The target website might be:
- Down or unreachable
- Blocking automated requests
- Requiring authentication
- Having network issues

## Advanced Usage

### Batch Scanning Multiple Sites

Create a script to scan multiple sites:

```bash
#!/bin/bash
urls=("https://example.com" "https://github.com" "https://google.com")

for url in "${urls[@]}"
do
  echo "Scanning $url..."
  curl -X POST http://localhost:3001/api/scan \
    -H "Content-Type: application/json" \
    -d "{\"url\":\"$url\"}" \
    -s | jq '.data.score'
  echo "---"
done
```

### Integrating with CI/CD

Add SEO checking to your deployment pipeline:

```yaml
# .github/workflows/seo-check.yml
name: SEO Check
on: [push]
jobs:
  seo-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v2
      - name: Check SEO
        run: |
          curl -X POST http://your-seo-checker.com/api/scan \
            -H "Content-Type: application/json" \
            -d '{"url":"https://your-site.com"}' \
            | jq '.data.score'
```

## Production Deployment

### Environment Variables

Create a `.env` file in the backend directory:

```env
PORT=3001
NODE_ENV=production
```

### Build for Production

```bash
# Build both frontend and backend
npm run build

# Start backend in production mode
cd backend
node dist/server.js

# Serve frontend (use nginx, apache, or any static server)
```

### Docker Deployment (Optional)

You can containerize the application for easier deployment:

```dockerfile
# Example Dockerfile for backend
FROM node:18-alpine
WORKDIR /app
COPY backend/package*.json ./
RUN npm ci --only=production
COPY backend/dist ./dist
EXPOSE 3001
CMD ["node", "dist/server.js"]
```

## Tips for Best Results

1. **Test with HTTPS URLs** - More accurate results
2. **Check Multiple Pages** - Scan homepage, blog posts, product pages
3. **Regular Monitoring** - Run scans after each deployment
4. **Compare Scores** - Track improvements over time
5. **Fix Critical Issues First** - Address FAIL items before WARNING items

## Support

For issues or questions:
1. Check the README.md for documentation
2. Review TEST_RESULTS.md for verification
3. Examine the code in `backend/src/services/seoScanner.ts`

Happy scanning!
