import { launchMaskedResourceColab, launchResourceColab, toErrorMessage } from '../api/client.js';

/**
 * Opens an authorized Google Colab notebook directly in a new browser tab
 * via a protected LMS UUID launch endpoint (never exposing Drive/Colab links in advance).
 */
export async function openProtectedColabNotebook({ colabPath, token } = {}) {
  if (!colabPath && !token) {
    throw new Error('Google Colab launch endpoint is unavailable.');
  }

  const popup = typeof window !== 'undefined' ? window.open('about:blank', '_blank') : null;
  if (popup) {
    try {
      popup.opener = null;
    } catch {
      /* ignore cross-window opener restrictions */
    }
  }

  try {
    const data = colabPath
      ? await launchResourceColab(colabPath)
      : await launchMaskedResourceColab(token);

    if (!data?.colabUrl) {
      if (popup && !popup.closed) popup.close();
      throw new Error('Google Colab launch link is unavailable.');
    }

    if (popup && !popup.closed) {
      popup.location.replace(data.colabUrl);
      return {
        opened: true,
        popupBlocked: false,
        colabUrl: data.colabUrl,
        title: data.title || 'Google Colab Notebook',
        message:
          data.copyInstructions ||
          'Opened in Google Colab. Use File → Save a copy in Drive to run and edit your personal copy.',
      };
    }

    return {
      opened: false,
      popupBlocked: true,
      colabUrl: data.colabUrl,
      title: data.title || 'Google Colab Notebook',
      message: 'Popup was blocked by the browser. Click below to open Google Colab.',
    };
  } catch (err) {
    if (popup && !popup.closed) popup.close();
    throw new Error(toErrorMessage(err, 'Unable to open this notebook in Google Colab.'));
  }
}
