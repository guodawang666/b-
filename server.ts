import express from 'express';
import { createServer as createViteServer } from 'vite';
import axios from 'axios';
import { stringify } from 'csv-stringify/sync';
import JSZip from 'jszip';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '10mb' }));

  // CORS middleware for external deployments
  app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept');
    res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(200);
    }
    next();
  });

  const commonHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Referer': 'https://www.bilibili.com/',
    'Origin': 'https://www.bilibili.com',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  };

  // Helper function to recursively add directories to zip
  function addDirectoryToZip(zip: JSZip, localDirPath: string, zipDirPath: string) {
    if (!fs.existsSync(localDirPath)) return;
    const items = fs.readdirSync(localDirPath);
    for (const item of items) {
      const fullPath = path.join(localDirPath, item);
      const itemZipPath = zipDirPath ? `${zipDirPath}/${item}` : item;
      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        addDirectoryToZip(zip, fullPath, itemZipPath);
      } else {
        zip.file(itemZipPath, fs.readFileSync(fullPath));
      }
    }
  }

  // === Download entire project zip ===
  app.get('/api/download-project', async (req, res) => {
    try {
      const zip = new JSZip();

      // Add individual key files
      const filesToInclude = [
        'crawler.py',
        'requirements.txt',
        'server.ts',
        'package.json',
        'tsconfig.json',
        'vite.config.ts',
        'index.html',
        'README.md',
        '.env.example',
        'metadata.json'
      ];

      for (const file of filesToInclude) {
        const filePath = path.join(process.cwd(), file);
        if (fs.existsSync(filePath)) {
          zip.file(file, fs.readFileSync(filePath, 'utf-8'));
        }
      }

      // Add src directory
      const srcPath = path.join(process.cwd(), 'src');
      addDirectoryToZip(zip, srcPath, 'src');

      const content = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="bilibili-crawler-project.zip"');
      res.send(content);
    } catch (error: any) {
      console.error('Zip generation failed:', error);
      res.status(500).send('Failed to generate project zip');
    }
  });

  // === Bilibili Scraping Proxy Logic for Preview ===
  app.get('/api/video-info', async (req, res) => {
    const { bvid } = req.query;
    try {
      const response = await axios.get(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`, {
        headers: commonHeaders
      });
      res.json(response.data);
    } catch (error) {
      console.error('Video Info Error:', error);
      res.status(500).json({ code: -1, message: 'Failed to fetch video info' });
    }
  });

  app.get('/api/comments/main', async (req, res) => {
    const { oid, next = 0 } = req.query;
    try {
      const response = await axios.get(`https://api.bilibili.com/x/v2/reply/main?oid=${oid}&type=1&next=${next}&ps=20&mode=3`, {
        headers: commonHeaders
      });
      console.log(`Bilibili Main Reply Code: ${response.data.code}`);
      res.json(response.data);
    } catch (error) {
      console.error('Comments Main Error:', error);
      res.status(500).json({ code: -1, message: 'Failed to fetch main comments' });
    }
  });

  app.get('/api/comments/sub', async (req, res) => {
    const { oid, root, pn = 1 } = req.query;
    try {
      const response = await axios.get(`https://api.bilibili.com/x/v2/reply/reply?oid=${oid}&type=1&root=${root}&pn=${pn}&ps=10`, {
        headers: commonHeaders
      });
      res.json(response.data);
    } catch (error) {
      console.error('Comments Sub Error:', error);
      res.status(500).json({ code: -1, message: 'Failed to fetch sub-comments' });
    }
  });

  app.post('/api/export-csv', (req, res) => {
    const { data } = req.body;
    try {
      const csvStr = stringify(data, {
        header: true,
        bom: true // Add Byte Order Mark for Excel recognition
      });
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="bilibili_comments.csv"');
      res.send(csvStr);
    } catch (error) {
      res.status(500).send('Export failed');
    }
  });

  // Vite integration
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
