export class VideoReward {
  constructor(video, reportError) {
    this.video = video;
    this.reportError = reportError;
  }

  active = false;
  attempt = 0;

  update(qualified) {
    if (!qualified) {
      this.active = false;
      this.attempt++;
      this.video.pause();
      return;
    }
    if (this.active || this.video.ended) return;
    this.active = true;
    const attempt = ++this.attempt;
    this.video.play().catch(error => {
      if (attempt === this.attempt) this.reportError(error);
    });
  }
}
