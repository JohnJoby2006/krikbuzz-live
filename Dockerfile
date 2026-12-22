FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --create-home cricket && mkdir /data && chown cricket /data
COPY server.py .
COPY web ./web
ENV DB=/data/match.db PORT=8000
USER cricket
EXPOSE 8000
CMD ["python","server.py"]
