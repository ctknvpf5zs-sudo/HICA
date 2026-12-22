onmessage = e => setTimeout(() => postMessage(e.data.id), e.data.ms);
