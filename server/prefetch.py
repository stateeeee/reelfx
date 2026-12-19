"""Pre-scarica i modelli (whisper + pesi htdemucs). Usato da Installa ReelFX.command e installa.ps1."""
from common import WHISPER_REPO


def main():
    from huggingface_hub import snapshot_download
    print("Scarico il modello Whisper (~1.6 GB)...", flush=True)
    snapshot_download(WHISPER_REPO)
    print("Scarico i pesi htdemucs...", flush=True)
    from demucs.pretrained import get_model
    get_model("htdemucs")
    print("Modelli pronti.")


if __name__ == "__main__":
    main()
