FROM python:3.13-slim-bookworm
RUN pip install --no-cache-dir pytest==9.2.0 && useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin runner
COPY server.py /srv/server.py
RUN mkdir /work && chmod 755 /srv && chmod 644 /srv/server.py
EXPOSE 9000
HEALTHCHECK --interval=30s --timeout=3s CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:9000/', timeout=2)"]
# PID 1 obligatoire : c'est ce qui permet de tuer tout processus laissé par une commande.
CMD ["python", "-u", "/srv/server.py"]
