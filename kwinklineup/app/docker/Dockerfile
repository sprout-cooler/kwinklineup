# Dockerfile —— fpk / 独立 Docker 共用的同一份镜像（fpk-package-spec §6.3）
#
# 构建上下文 = kwinklineup/app/（compose 里 context: ..）
# 零 npm 依赖：后端只用 Node 内置模块，不需要 npm install，也没有 .node 原生模块
# （金标准 C1：跨平台依赖只用纯 JS/WASM）。
#
# ⚠️ ARG BASE_IMAGE 留切换口：NAS 拉不动 Docker Hub 时改国内镜像站即可，
#    不用改主体，例如 docker.m.daocloud.io/library/node:22-alpine
#
# ⚠️ 双形态开关在服务端：SOCKET_PATH 非空 → Unix Socket（fnOS 统一网关）；
#    为空 → TCP 0.0.0.0:PORT（本地开发 / 第三方 NAS）。CMD 只负责打印形态后 exec。
ARG BASE_IMAGE=node:22-alpine
FROM ${BASE_IMAGE}

ENV NODE_ENV=production \
    DATA_DIR=/data \
    STATIC_DIR=/srv/www \
    PORT=8787

WORKDIR /srv
COPY server/ /srv/server/
COPY www/ /srv/www/

RUN mkdir -p /data

EXPOSE 8787

CMD ["sh", "-c", "if [ -n \"$SOCKET_PATH\" ]; then echo '[kwinklineup] gateway mode (unix socket)'; else echo '[kwinklineup] standalone mode (tcp)'; fi; exec node /srv/server/server.js"]
