import requests
import pandas as pd
import time
import random
import logging
import os
import re
from datetime import datetime

# ==========================================
# CONFIG 配置区域
# ==========================================
CONFIG = {
    "BVID": "BV1mx411c7S4",  # 目标视频 BVID
    "MAX_COMMENTS": 500,     # 最大抓取评论数 (包含回复)
    "DELAY_RANGE": (1.5, 3.5), # 请求间隔范围 (秒)
    "RETRIES": 3,           # 失败重试次数
    "HEADERS": {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36",
        "Referer": "https://www.bilibili.com/",
        # 如果遇到抓取限制，请在这里填入你的 Cookie
        "Cookie": "" 
    },
    "OUTPUT_FILE": "bilibili_comments.csv"
}

# 设置日志
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    handlers=[logging.StreamHandler()]
)
logger = logging.getLogger(__name__)

class BiliCommentCrawler:
    def __init__(self, config):
        self.config = config
        self.comments_data = []
        self.video_title = ""
        self.aid = ""
        self.bvid = config["BVID"]
        self.session = requests.Session()
        self.session.headers.update(config["HEADERS"])

    def _get_aid_and_title(self):
        """获取视频 aid 和标题"""
        url = f"https://api.bilibili.com/x/web-interface/view?bvid={self.bvid}"
        try:
            res = self.session.get(url, timeout=10).json()
            if res["code"] == 0:
                self.aid = res["data"]["aid"]
                self.video_title = res["data"]["title"]
                logger.info(f"成功获取视频信息: {self.video_title} (aid: {self.aid})")
                return True
            else:
                logger.error(f"获取视频信息失败: {res['message']}")
        except Exception as e:
            logger.error(f"网络异常: {e}")
        return False

    def _parse_reply(self, reply, root_id=0, level=1, replied_user=""):
        """解析单条评论数据"""
        # 时间转换
        dt_object = datetime.fromtimestamp(reply["ctime"])
        
        return {
            "视频标题": self.video_title,
            "BVID": self.bvid,
            "评论ID": reply["rpid"],
            "根评论ID": root_id if root_id != 0 else reply["rpid"],
            "用户名": reply["member"]["uname"],
            "用户ID": reply["member"]["mid"],
            "评论内容": reply["content"]["message"].replace("\n", " "),
            "点赞数": reply["like"],
            "评论时间": dt_object.strftime("%Y-%m-%d %H:%M:%S"),
            "回复数": reply["count"],
            "评论层级": level,
            "被回复用户名": replied_user
        }

    def fetch_sub_comments(self, root_id, total_count):
        """抓取楼中楼回复"""
        pn = 1
        sub_count = 0
        while sub_count < total_count:
            url = f"https://api.bilibili.com/x/v2/reply/reply?oid={self.aid}&type=1&root={root_id}&pn={pn}&ps=10"
            logger.info(f"  正在抓取回复 [根ID: {root_id}] 第 {pn} 页")
            
            try:
                res = self.session.get(url, timeout=10).json()
                if res["code"] == 0 and res["data"]["replies"]:
                    for reply in res["data"]["replies"]:
                        data = self._parse_reply(reply, root_id=root_id, level=2, replied_user=reply.get("replied_uname", ""))
                        self.comments_data.append(data)
                        sub_count += 1
                        if len(self.comments_data) >= self.config["MAX_COMMENTS"]:
                            return
                    
                    pn += 1
                    time.sleep(random.uniform(*self.config["DELAY_RANGE"]))
                else:
                    break
            except Exception as e:
                logger.error(f"抓取回复异常: {e}")
                break

    def run(self):
        """执行抓取逻辑"""
        if not self._get_aid_and_title():
            return

        next_cursor = 0
        while len(self.comments_data) < self.config["MAX_COMMENTS"]:
            # mode=3 表示热度优先/默认排序
            url = f"https://api.bilibili.com/x/v2/reply/main?oid={self.aid}&type=1&next={next_cursor}&ps=20&mode=3"
            logger.info(f"正在抓取一级评论 (当前已抓取: {len(self.comments_data)})")

            try:
                res = self.session.get(url, timeout=10).json()
                if res["code"] == 0:
                    data = res["data"]
                    if not data["replies"]:
                        logger.info("所有评论已抓取完毕")
                        break

                    for reply in data["replies"]:
                        # 1. 抓取当前一级评论
                        main_comment = self._parse_reply(reply)
                        self.comments_data.append(main_comment)
                        
                        # 2. 如果有回复，则抓取楼中楼
                        if reply["count"] > 0:
                            self.fetch_sub_comments(reply["rpid"], reply["count"])
                        
                        if len(self.comments_data) >= self.config["MAX_COMMENTS"]:
                            break

                    next_cursor = data["cursor"]["next"]
                    time.sleep(random.uniform(*self.config["DELAY_RANGE"]))
                    
                    if data["cursor"]["is_end"]:
                        logger.info("评论区已到底")
                        break
                else:
                    logger.error(f"抓取一级评论失败: {res['message']}")
                    break
            except Exception as e:
                logger.error(f"抓取异常: {e}")
                break

        self.save_data()

    def save_data(self):
        """导出数据"""
        if not self.comments_data:
            logger.warning("未抓取到任何数据")
            return

        df = pd.DataFrame(self.comments_data)
        # 去重
        df.drop_duplicates(subset=["评论ID"], inplace=True)
        
        file_name = self.config["OUTPUT_FILE"]
        df.to_csv(file_name, index=False, encoding="utf-8-sig")
        logger.info(f"爬取任务完成！共计 {len(df)} 条数据已保存至: {file_name}")

if __name__ == "__main__":
    # 解析输入，支持 BVID 或 链接
    input_str = CONFIG["BVID"]
    if "bilibili.com/video/" in input_str:
        bvid_match = re.search(r"BV[a-zA-Z0-9]+", input_str)
        if bvid_match:
            CONFIG["BVID"] = bvid_match.group()
            logger.info(f"提取出 BVID: {CONFIG['BVID']}")

    crawler = BiliCommentCrawler(CONFIG)
    crawler.run()
