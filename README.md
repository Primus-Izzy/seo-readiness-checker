# SEO Readiness Checker

A comprehensive web-based platform for scanning websites and generating detailed SEO readiness reports. Built with the same technology stack as Team-Games platform: React, TypeScript, Express, and TailwindCSS.

## Features

### Comprehensive SEO Analysis

- **Meta Tags Analysis**: Title, description, viewport, canonical, robots
- **Open Graph Tags**: Social media optimization (Facebook, LinkedIn)
- **Twitter Card Tags**: Twitter-specific meta tags
- **Content Structure**: H1-H6 heading hierarchy analysis
- **Technical SEO**: HTTPS, structured data/schema markup
- **Image Optimization**: Alt text analysis for accessibility
- **Performance Metrics**: Page load time and size analysis
- **Accessibility**: Language declaration and character encoding

### Real-Time Scanning

- Fast website analysis in seconds
- Visual score calculation (0-100)
- Color-coded status indicators (Pass, Warning, Fail)
- Detailed recommendations for improvements

### User-Friendly Interface

- Clean, modern UI built with TailwindCSS
- Responsive design for all devices
- Real-time loading states
- Error handling and validation

## Technology Stack

### Frontend
- **React 18** - UI library
- **TypeScript** - Type safety
- **Vite** - Build tool and dev server
- **TailwindCSS** - Styling framework

### Backend
- **Node.js** (>= 20) - Runtime environment (native fetch)
- **Express** - Web framework
- **TypeScript** - Type safety
- **Cheerio** - HTML parsing and analysis

### Development Tools
- **ESLint** - Code linting
- **Prettier** - Code formatting
- **node:test** - Built-in Node.js test runner
- **Concurrently** - Run multiple scripts

## Security

The scanner fetches arbitrary URLs on behalf of users, so the backend enforces:

- **SSRF protection**: URLs are validated and hostnames are DNS-resolved before
  fetching; private, loopback, link-local, CGNAT, and cloud-metadata address
  ranges are rejected — including on every redirect hop.
- **Timeouts**: outbound fetches abort after 15 seconds.
- **Size caps**: responses are streamed with a 5 MB hard limit; request bodies
  are capped at 10 KB.
- **Rate limiting**: 100 requests per 15 minutes per IP (proxy-aware).
- **Helmet** security headers and no `x-powered-by`.

## Installation

### Prerequisites

- Node.js >= 18.0.0
- npm >= 9.0.0

### Setup

1. Clone or navigate to the project directory:

```bash
cd "SEO Readiness Checker"
```

2. Install dependencies:

```bash
npm install
```

This will install dependencies for both the root, backend, and frontend workspaces.

3. (Optional) Configure environment variables. The server reads `PORT` (default 3001) and `NODE_ENV` from the environment — no `.env` file is required. [.env.production](.env.production) is provided for running the production build locally via `node --env-file`.

## Usage

### Development Mode

Run both frontend and backend concurrently:

```bash
npm run dev
```

This will start:
- Backend API server on http://localhost:3001
- Frontend development server on http://localhost:3000

### Individual Services

Run backend only:
```bash
npm run dev:backend
```

Run frontend only:
```bash
npm run dev:frontend
```

### Production Build

Build both frontend and backend:

```bash
npm run build
```

Start the production server (serves the API **and** the built frontend on one port):

```bash
npm start
```

Set `NODE_ENV=production` so the server serves the frontend bundle (on Windows PowerShell: `$env:NODE_ENV='production'; npm start`).

## Deployment

The app deploys as a single Node web service. Two ready-made options are included:

### Option A: Render (easiest, free tier)

1. Push this repository to GitHub.
2. In the [Render dashboard](https://dashboard.render.com), choose **New → Blueprint** and select the repo — [render.yaml](render.yaml) configures everything (build, start, health check, `NODE_ENV`).
3. Deploy. Your app will be live at `https://<service-name>.onrender.com`.

### Option B: Docker (Railway, Fly.io, any container host)

A production multi-stage [Dockerfile](Dockerfile) is included:

```bash
docker build -t seo-readiness-checker .
```

```bash
docker run -p 3001:3001 seo-readiness-checker
```

Both options serve the frontend and API from the same origin, so no CORS or API-URL configuration is needed.

## API Endpoints

### POST /api/scan

Scan a website for SEO analysis.

**Request:**
```json
{
  "url": "https://example.com"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "url": "https://example.com",
    "scannedAt": "2025-12-30T...",
    "score": 85,
    "title": {
      "status": "pass",
      "message": "Title is present and optimized",
      "value": "Example Domain"
    },
    ...
  }
}
```

### GET /health

Health check endpoint.

**Response:**
```json
{
  "status": "healthy",
  "timestamp": "2025-12-30T..."
}
```

## Project Structure

```
SEO Readiness Checker/
├── backend/
│   ├── src/
│   │   ├── services/
│   │   │   └── seoScanner.ts    # Core SEO scanning logic
│   │   ├── types/
│   │   │   └── seo.ts           # TypeScript interfaces
│   │   └── server.ts            # Express server
│   ├── package.json
│   └── tsconfig.json
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── Header.tsx       # Header component
│   │   │   ├── ScanForm.tsx     # URL input form
│   │   │   └── ReportView.tsx   # SEO report display
│   │   ├── types/
│   │   │   └── seo.ts           # TypeScript interfaces
│   │   ├── App.tsx              # Main app component
│   │   ├── main.tsx             # Entry point
│   │   └── index.css            # Global styles
│   ├── index.html
│   ├── package.json
│   ├── vite.config.ts
│   └── tailwind.config.js
├── package.json                 # Root package with workspaces
└── README.md
```

## SEO Checks Performed

### 1. Basic Meta Tags
- Page title (30-60 characters recommended)
- Meta description (120-160 characters recommended)
- Viewport meta tag
- Canonical URL
- Robots meta tag
- Language declaration
- Character encoding (UTF-8)

### 2. Open Graph Protocol
- og:title
- og:description
- og:image
- og:url
- og:type

### 3. Twitter Card
- twitter:card
- twitter:title
- twitter:description
- twitter:image

### 4. Content Structure
- H1 tag presence and uniqueness
- Heading hierarchy (H1-H6)
- Content length (visible word count, scripts/styles excluded)
- Internal vs external link analysis

### 5. Crawlability
- robots.txt presence (and detection of site-wide `Disallow: /`)
- XML sitemap (declared in robots.txt or at /sitemap.xml)

### 6. Technical SEO
- HTTPS implementation
- Mixed content detection (http:// resources on HTTPS pages)
- Favicon (declared in HTML or at /favicon.ico)
- Structured data (JSON-LD schema, with JSON validity check and @type extraction)
- Image alt attributes

### 7. Performance
- Page load time
- Page size (KB)

## Scoring System

The SEO score is calculated across **all** checks:
- **Pass**: 1 point
- **Warning**: 0.5 points
- **Fail**: 0 points
- **Info** (not applicable, e.g. mixed content on an http page): excluded from scoring

Score ranges:
- **80-100**: Excellent SEO readiness (Green)
- **60-79**: Good, needs improvement (Yellow)
- **0-59**: Poor, requires attention (Red)

## Development

### Code Quality

Lint code:
```bash
npm run lint
```

Format code:
```bash
npm run format
```

### Testing

Run the backend test suite (scanner analysis logic + SSRF guard):

```bash
npm test
```

## Rate Limiting

The API implements rate limiting to prevent abuse:
- 100 requests per 15 minutes per IP address

## Contributing

1. Follow the existing code structure
2. Use TypeScript for type safety
3. Format code with Prettier
4. Lint code with ESLint
5. Write tests for new features

## License

This project is private and for educational purposes.

## Acknowledgments

Built using the same technology stack as the Team-Games platform, demonstrating modern web development practices with React, TypeScript, and Express.

## References

Based on 2025 SEO best practices:
- [Top 10 SEO Friendly Meta Tags You Must Use in 2025](https://cronbay-tech.com/blog/seo-friendly-meta-tags-youshould-use-in-2025/)
- [Meta Tags in SEO: Complete Guide 2025](https://wellows.com/blog/meta-tags/)
- [SEO in 2025: Essential Metrics You Need to Track for Success](https://thatware.co/seo-essential-metrics-you-need-to-track-for-success/)
- [Technical SEO Checklist 2025: Complete Implementation Guide](https://www.digitalapplied.com/blog/technical-seo-checklist-2025)
