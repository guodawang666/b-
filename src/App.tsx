import React, { useState, useEffect, useRef } from 'react';
import { 
  Search, 
  Download, 
  Play, 
  AlertCircle, 
  CheckCircle2, 
  Loader2, 
  Settings, 
  ChevronDown,
  ExternalLink,
  Github,
  Terminal,
  FileCode,
  Table as TableIcon,
  Pause,
  Clock,
  Package,
  FolderArchive
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// --- Types ---
interface Comment {
  视频标题: string;
  BVID: string;
  评论ID: number;
  根评论ID: number;
  用户名: string;
  用户ID: number;
  评论内容: string;
  点赞数: number;
  评论时间: string;
  回复数: number;
  评论层级: number;
  被回复用户名: string;
}

interface VideoInfo {
  title: string;
  aid: number;
  bvid: string;
  pic: string;
  author: string;
}

// --- Main Component ---
export default function App() {
  const [url, setUrl] = useState('BV1mx411c7S4');
  const [maxCount, setMaxCount] = useState(100);
  const [isCrawling, setIsCrawling] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const [comments, setComments] = useState<Comment[]>([]);
  const [videoInfo, setVideoInfo] = useState<VideoInfo | null>(null);
  const [status, setStatus] = useState<'idle' | 'fetching_info' | 'fetching_comments' | 'completed' | 'error'>('idle');
  const [log, setLog] = useState<{msg: string, type: 'info' | 'success' | 'warning' | 'error'}[]>([]);
  
  const abortController = useRef<AbortController | null>(null);
  const logEndRef = useRef<HTMLDivElement>(null);

  // Auto scroll logs
  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [log]);

  const addLog = (msg: string, type: 'info' | 'success' | 'warning' | 'error' = 'info') => {
    setLog(prev => [...prev, { msg, type }]);
  };

  const parseBvid = (input: string) => {
    const match = input.match(/BV[a-zA-Z0-9]+/);
    return match ? match[0] : null;
  };

  const handleStart = async () => {
    const bvid = parseBvid(url);
    if (!bvid) {
      addLog('Invalid BVID or URL', 'error');
      setStatus('error');
      return;
    }

    setIsCrawling(true);
    setStatus('fetching_info');
    setComments([]);
    setLog([]);
    setProgress(0);
    addLog(`Initialized crawler for ${bvid}`);

    try {
      // 1. Get Video info
      const infoRes = await fetch(`/api/video-info?bvid=${bvid}`);
      const infoData = await infoRes.json();
      
      if (infoData.code !== 0) throw new Error(infoData.message);
      
      const info: VideoInfo = {
        title: infoData.data.title,
        aid: infoData.data.aid,
        bvid: infoData.data.bvid,
        pic: infoData.data.pic,
        author: infoData.data.owner.name
      };
      setVideoInfo(info);
      addLog(`Connected: ${info.title} by ${info.author}`, 'success');
      
      // 2. Start Comment Fetching Loop
      setStatus('fetching_comments');
      let currentCount = 0;
      let nextCursor = 0;
      let allComments: Comment[] = [];

      while (currentCount < maxCount) {
        if (isPaused) {
          addLog('Crawler paused...', 'warning');
          await new Promise(resolve => {
            const interval = setInterval(() => {
              if (!isPaused) {
                clearInterval(interval);
                resolve(null);
              }
            }, 500);
          });
          addLog('Resuming crawl...');
        }

        const mainRes = await fetch(`/api/comments/main?oid=${info.aid}&next=${nextCursor}`);
        const mainData = await mainRes.json();

        if (mainData.code !== 0) {
          addLog(`API Error (Code ${mainData.code}): ${mainData.message || 'Access Denied'}`, 'error');
          if (mainData.code === 412) addLog('Risk Control triggered. Use a valid Cookie.', 'warning');
          break;
        }

        if (!mainData.data.replies || mainData.data.replies.length === 0) {
          addLog('No more replies found at this cursor.', 'info');
          break;
        }

        for (const reply of mainData.data.replies) {
          if (currentCount >= maxCount) break;

          const mainComment: Comment = {
            视频标题: info.title,
            BVID: info.bvid,
            评论ID: reply.rpid,
            根评论ID: reply.rpid,
            用户名: reply.member.uname,
            用户ID: reply.member.mid,
            评论内容: reply.content.message,
            点赞数: reply.like,
            评论时间: new Date(reply.ctime * 1000).toLocaleString(),
            回复数: reply.count,
            评论层级: 1,
            被回复用户名: ''
          };

          allComments.push(mainComment);
          currentCount++;
          setComments([...allComments]);
          setProgress(Math.min(100, (currentCount / maxCount) * 100));

          // Fetch Sub-comments if exist
          if (reply.count > 0 && currentCount < maxCount) {
            addLog(`Expanding floor for ID: ${reply.rpid}`, 'info');
            const subRes = await fetch(`/api/comments/sub?oid=${info.aid}&root=${reply.rpid}`);
            const subData = await subRes.json();
            
            if (subData.code === 0 && subData.data.replies) {
              for (const subReply of subData.data.replies) {
                if (currentCount >= maxCount) break;
                allComments.push({
                  视频标题: info.title,
                  BVID: info.bvid,
                  评论ID: subReply.rpid,
                  根评论ID: reply.rpid,
                  用户名: subReply.member.uname,
                  用户ID: subReply.member.mid,
                  评论内容: subReply.content.message,
                  点赞数: subReply.like,
                  评论时间: new Date(subReply.ctime * 1000).toLocaleString(),
                  回复数: subReply.count,
                  评论层级: 2,
                  被回复用户名: subReply.replied_uname || ''
                });
                currentCount++;
                setComments([...allComments]);
                setProgress(Math.min(100, (currentCount / maxCount) * 100));
              }
            }
          }
        }

        if (mainData.data.cursor.is_end) break;
        nextCursor = mainData.data.cursor.next;
        
        // Rate limit simulation
        await new Promise(r => setTimeout(r, 1000));
      }

      setStatus('completed');
      addLog(`Finished! Captured ${allComments.length} comments.`, 'success');

    } catch (err: any) {
      addLog(`Error: ${err.message}`, 'error');
      setStatus('error');
    } finally {
      setIsCrawling(false);
    }
  };

  const handleExport = async () => {
    if (comments.length === 0) return;
    
    const response = await fetch('/api/export-csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: comments })
    });
    
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bilibili_comments_${videoInfo?.bvid || 'data'}.csv`;
    a.click();
  };

  const handleDownloadProjectZip = () => {
    window.location.href = '/api/download-project';
  };

  return (
    <div className="min-h-screen bg-[#F4F5F7] text-[#1D2129] font-sans selection:bg-[#fb7299]/20">
      {/* Header */}
      <header className="bg-white border-b border-[#E5E6EB] px-8 py-4 flex items-center justify-between sticky top-0 z-50">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-[#fb7299] rounded-xl flex items-center justify-center shadow-lg shadow-[#fb7299]/20">
            <Search className="text-white w-6 h-6" />
          </div>
          <div>
            <h1 className="font-bold text-lg leading-tight">BiliCrawler Pro</h1>
            <p className="text-xs text-[#86909C] font-mono">Bilibili Comment Scraper Utility v2.1</p>
          </div>
        </div>
        
        <div className="flex items-center gap-3">
          <button
            onClick={handleDownloadProjectZip}
            className="flex items-center gap-1.5 text-xs font-bold px-4 py-2 bg-[#1D2129] text-white hover:bg-black rounded-xl shadow-md transition-all active:scale-95 cursor-pointer"
            title="下载包含前端、后端与 Python 爬虫的完整 ZIP 源码包"
          >
            <FolderArchive className="w-4 h-4 text-[#fb7299]" />
            下载完整工程 ZIP
          </button>
          <div className="flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 bg-[#E8FFFB] text-[#00B42A] rounded-full border border-[#AFF0E5]">
            <CheckCircle2 className="w-3.5 h-3.5" />
            API Connected
          </div>
        </div>
      </header>

      <main className="max-w-[1400px] mx-auto p-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
        
        {/* Left: Controls & Info */}
        <div className="lg:col-span-4 space-y-6">
          
          <section className="bg-white rounded-3xl p-6 border border-[#E5E6EB] shadow-sm space-y-4">
            <h2 className="flex items-center gap-2 font-bold text-[#1D2129]">
              <Settings className="w-4 h-4 text-[#fb7299]" />
              Crawler Config
            </h2>
            
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#4E5969] uppercase tracking-wider">Input BVID / URL</label>
                <div className="relative">
                  <input 
                    type="text" 
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="e.g. BV1mx411c7S4"
                    disabled={isCrawling}
                    className="w-full bg-[#F2F3F5] border-transparent focus:border-[#fb7299] focus:bg-white rounded-xl py-3 pl-4 pr-10 text-sm transition-all outline-none"
                  />
                  <Terminal className="absolute right-3 top-3.5 w-4 h-4 text-[#86909C]" />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#4E5969] uppercase tracking-wider">Max Comments</label>
                <div className="flex items-center gap-4">
                  <input 
                    type="range" 
                    min="20" 
                    max="1000" 
                    step="20"
                    value={maxCount}
                    onChange={(e) => setMaxCount(parseInt(e.target.value))}
                    disabled={isCrawling}
                    className="flex-1 accent-[#fb7299] h-1.5 bg-[#E5E6EB] rounded-lg appearance-none cursor-pointer"
                  />
                  <span className="text-sm font-mono font-bold text-[#fb7299] w-12 text-right">{maxCount}</span>
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                {!isCrawling ? (
                  <button 
                    onClick={handleStart}
                    className="flex-1 bg-[#fb7299] hover:bg-[#eb618a] text-white font-bold py-3 rounded-xl flex items-center justify-center gap-2 transition-transform active:scale-95 shadow-lg shadow-[#fb7299]/20"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    Run Crawler
                  </button>
                ) : (
                  <>
                    <button 
                      onClick={() => setIsPaused(!isPaused)}
                      className="flex-1 bg-[#1D2129] text-white font-bold py-3 rounded-xl flex items-center justify-center gap-2 transition-colors"
                    >
                      {isPaused ? <Play className="w-4 h-4 fill-current" /> : <Pause className="w-4 h-4 fill-current" />}
                      {isPaused ? 'Resume' : 'Pause'}
                    </button>
                    <button 
                      onClick={() => window.location.reload()}
                      className="px-4 border border-[#E5E6EB] hover:bg-red-50 hover:text-red-500 rounded-xl transition-colors"
                    >
                      Stop
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>

          {videoInfo && (
            <motion.section 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-white rounded-3xl overflow-hidden border border-[#E5E6EB] shadow-sm"
            >
              <div className="h-24 bg-gradient-to-br from-[#fb7299] to-[#ff9bab] relative">
                <div className="absolute -bottom-8 left-6 w-16 h-16 rounded-2xl border-4 border-white overflow-hidden shadow-lg">
                  <img src={videoInfo.pic} alt="Cover" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                </div>
              </div>
              <div className="p-6 pt-10 space-y-3">
                <h3 className="font-bold text-sm line-clamp-2">{videoInfo.title}</h3>
                <div className="flex items-center justify-between text-xs font-medium text-[#86909C]">
                  <span>By {videoInfo.author}</span>
                  <span className="font-mono">{videoInfo.bvid}</span>
                </div>
                <div className="pt-2">
                   <a 
                    href={`https://www.bilibili.com/video/${videoInfo.bvid}`} 
                    target="_blank" 
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-[#00AEEC] font-bold hover:underline"
                   >
                    View Original <ExternalLink className="w-3 h-3" />
                   </a>
                </div>
              </div>
            </motion.section>
          )}

          {/* Console Output */}
          <section className="bg-[#1D2129] rounded-3xl p-6 shadow-xl space-y-4">
            <h2 className="flex items-center justify-between font-bold text-white text-sm uppercase tracking-widest">
              Live Logs
              <div className="flex gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse"></span>
                <span className="w-1.5 h-1.5 rounded-full bg-yellow-500"></span>
                <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
              </div>
            </h2>
            <div className="h-48 overflow-y-auto font-mono text-[10px] space-y-1 custom-scrollbar">
              {log.length === 0 && <p className="text-[#4E5969]">Waiting for command...</p>}
              {log.map((entry, i) => (
                <div key={i} className={cn(
                  "flex gap-2",
                  entry.type === 'error' && "text-red-400",
                  entry.type === 'success' && "text-[#00B42A]",
                  entry.type === 'warning' && "text-yellow-400",
                  entry.type === 'info' && "text-[#86909C]"
                )}>
                  <span className="opacity-40">[{new Date().toLocaleTimeString('en-GB')}]</span>
                  <span>{entry.msg}</span>
                </div>
              ))}
              <div ref={logEndRef} />
            </div>
          </section>
        </div>

        {/* Right: Results Table */}
        <div className="lg:col-span-8 space-y-6">
          
          <div className="bg-white rounded-3xl p-8 border border-[#E5E6EB] shadow-sm min-h-[600px] flex flex-col">
            <div className="flex items-center justify-between mb-8">
              <div className="space-y-1">
                <h2 className="font-bold text-xl flex items-center gap-3">
                  <TableIcon className="w-6 h-6 text-[#fb7299]" />
                  Capture Feed
                </h2>
                <p className="text-sm text-[#86909C]">Live records of extracted structured data</p>
              </div>
              
              <button 
                onClick={handleExport}
                disabled={comments.length === 0}
                className={cn(
                  "flex items-center gap-2 px-6 py-2.5 rounded-xl font-bold transition-all shadow-lg",
                  comments.length > 0 
                    ? "bg-[#00AEEC] text-white hover:bg-[#0095c9] shadow-[#00AEEC]/20 active:scale-95" 
                    : "bg-[#F2F3F5] text-[#86909C] cursor-not-allowed"
                )}
              >
                <Download className="w-4 h-4" />
                Export CSV
              </button>
            </div>

            {/* Progress Bar */}
            {isCrawling && (
              <div className="mb-6 space-y-2">
                <div className="flex justify-between text-xs font-bold text-[#4E5969]">
                   <span className="flex items-center gap-2">
                    <Loader2 className="w-3 h-3 animate-spin text-[#fb7299]" />
                    Crawling Database...
                   </span>
                   <span className="font-mono">{comments.length} / {maxCount}</span>
                </div>
                <div className="h-2 bg-[#F2F3F5] rounded-full overflow-hidden">
                  <motion.div 
                    initial={{ width: 0 }}
                    animate={{ width: `${progress}%` }}
                    className="h-full bg-[#fb7299] shadow-[0_0_8px_rgba(251,114,153,0.4)]"
                  />
                </div>
              </div>
            )}

            <div className="flex-1 overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#F2F3F5]">
                    <th className="py-3 px-4 text-[11px] font-bold text-[#86909C] uppercase tracking-wider">Lvl</th>
                    <th className="py-3 px-4 text-[11px] font-bold text-[#86909C] uppercase tracking-wider">User</th>
                    <th className="py-3 px-4 text-[11px] font-bold text-[#86909C] uppercase tracking-wider">Content</th>
                    <th className="py-3 px-4 text-[11px] font-bold text-[#86909C] uppercase tracking-wider text-right">Likes</th>
                    <th className="py-3 px-4 text-[11px] font-bold text-[#86909C] uppercase tracking-wider text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="text-sm">
                  {comments.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-20 text-center">
                        <div className="flex flex-col items-center gap-4 text-[#86909C]">
                          <div className="w-16 h-16 bg-[#F2F3F5] rounded-full flex items-center justify-center">
                            <FileCode className="w-8 h-8 opacity-20" />
                          </div>
                          <p>Ready to pipeline data. Enter a BVID to begin.</p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    <AnimatePresence initial={false}>
                      {comments.slice().reverse().slice(0, 50).map((cmt, idx) => (
                        <motion.tr 
                          key={cmt.评论ID}
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          className={cn(
                            "border-b border-[#F2F3F5] hover:bg-[#F2F3F5]/30 transition-colors group",
                            cmt.评论层级 === 2 && "bg-white/50"
                          )}
                        >
                          <td className="py-4 px-4">
                            <span className={cn(
                              "text-[10px] font-bold px-1.5 py-0.5 rounded",
                              cmt.评论层级 === 1 ? "bg-blue-100 text-blue-600" : "bg-purple-100 text-purple-600"
                            )}>
                              L{cmt.评论层级}
                            </span>
                          </td>
                          <td className="py-4 px-4">
                            <div className="flex flex-col">
                              <span className="font-bold text-xs group-hover:text-[#fb7299] transition-colors">{cmt.用户名}</span>
                              <span className="text-[10px] text-[#86909C]">ID: {cmt.用户ID}</span>
                            </div>
                          </td>
                          <td className="py-4 px-4 max-w-xs xl:max-w-md">
                            <p className="line-clamp-2 text-xs leading-relaxed text-[#4E5969]">
                              {cmt.被回复用户名 && <span className="text-[#00AEEC] mr-1">@{cmt.被回复用户名}:</span>}
                              {cmt.评论内容}
                            </p>
                          </td>
                          <td className="py-4 px-4 text-right font-mono text-xs font-bold text-[#86909C]">
                            {cmt.点赞数.toLocaleString()}
                          </td>
                          <td className="py-4 px-4 text-right text-[10px] text-[#86909C]">
                            <div className="flex flex-col">
                              <span>{cmt.评论时间.split(' ')[0]}</span>
                              <span>{cmt.评论时间.split(' ')[1]}</span>
                            </div>
                          </td>
                        </motion.tr>
                      ))}
                    </AnimatePresence>
                  )}
                </tbody>
              </table>
              {comments.length > 50 && (
                <div className="py-4 text-center text-xs text-[#86909C] border-t border-[#F2F3F5] mt-auto">
                  Showing latest 50 of {comments.length} total records
                </div>
              )}
            </div>
          </div>

          {/* Integration Guide */}
          <section className="bg-white rounded-3xl p-8 border border-[#E5E6EB] shadow-sm grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="space-y-3">
              <h4 className="font-bold flex items-center gap-2 text-sm">
                <FileCode className="w-5 h-5 text-[#fb7299]" />
                Python 本地脚本
              </h4>
              <p className="text-xs text-[#86909C] leading-relaxed">
                如需海量爬取，可直接使用独立脚本 <code className="text-[#1D2129] font-mono">crawler.py</code>，支持断点重试与防风控延迟。
              </p>
              <div className="pt-1">
                <code className="bg-[#F2F3F5] px-2.5 py-1 rounded text-[11px] font-mono text-[#1D2129]">python crawler.py</code>
              </div>
            </div>

            <div className="space-y-3">
              <h4 className="font-bold flex items-center gap-2 text-sm">
                <FolderArchive className="w-5 h-5 text-[#00AEEC]" />
                打包源码下载
              </h4>
              <p className="text-xs text-[#86909C] leading-relaxed">
                一键打包下载包含前端、Node 后端、Python 爬虫与环境配置的完整 ZIP 源码包。
              </p>
              <div className="pt-1">
                <button
                  onClick={handleDownloadProjectZip}
                  className="bg-[#00AEEC] hover:bg-[#0095c9] text-white text-xs font-bold px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer shadow-sm shadow-[#00AEEC]/20"
                >
                  <Download className="w-3.5 h-3.5" />
                  下载 ZIP 压缩包
                </button>
              </div>
            </div>

            <div className="space-y-3">
              <h4 className="font-bold flex items-center gap-2 text-sm">
                <AlertCircle className="w-5 h-5 text-amber-500" />
                防风控建议
              </h4>
              <p className="text-xs text-[#86909C] leading-relaxed">
                B 站接口频控严格。建议单页请求间隔保持在 2-3 秒以上；若遇到 412 错误请在 CONFIG 中配置 Cookie。
              </p>
            </div>
          </section>
        </div>

      </main>

      {/* Footer */}
      <footer className="mt-20 border-t border-[#E5E6EB] bg-white py-12 px-8">
        <div className="max-w-[1400px] mx-auto flex flex-col md:flex-row justify-between items-center gap-8">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-[#fb7299] rounded-lg flex items-center justify-center">
              <Search className="text-white w-4 h-4" />
            </div>
            <span className="font-bold">BiliCrawler Pro</span>
          </div>
          <p className="text-sm text-[#86909C]">© 2024 Powered by AIS Build. All data is for research purposes.</p>
          <div className="flex gap-6">
             <a href="#" className="text-[#86909C] hover:text-[#fb7299] transition-colors"><Github className="w-5 h-5" /></a>
             <a href="#" className="text-[#86909C] hover:text-[#fb7299] transition-colors"><ExternalLink className="w-5 h-5" /></a>
          </div>
        </div>
      </footer>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 4px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: rgba(255,255,255,0.05);
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: #4E5969;
          border-radius: 10px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: #fb7299;
        }
      `}</style>
    </div>
  );
}
