# sudo docker build -t rbi-desk .

echo "running container"

sudo docker run --rm --name rbi-backend --network host \
  --env-file .env \
  -e OLLAMA_HOST=http://127.0.0.1:11434 \
  rbi-desk:latest