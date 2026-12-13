'use client';

import { LocateFixed, MapPin } from 'lucide-react';

type Props = {
  language?: string;
  demo: boolean;
  pending: boolean;
  unavailable: boolean;
  disabled?: boolean;
  onLive: () => void;
  onDemo: () => void;
};

export default function LocationModePicker({ language = 'English', demo, pending, unavailable, disabled, onLive, onDemo }: Props) {
  const locked = disabled || pending;
  const labels = language === 'Hindi' ? ['शुरुआती स्थान','लोकेशन मोड','लाइव लोकेशन','सिद्धापुरा टेस्ट','सिद्धापुरा की टेस्ट लोकेशन। यात्रा सिमुलेशन में होगी।','GPS लोकेशन प्राप्त हो रही है…','GPS उपलब्ध नहीं है। फिर कोशिश करें या सिद्धापुरा चुनें।','लाइव GPS सक्रिय है। अपडेट करने के लिए टैप करें।'] : language === 'Kannada' ? ['ಆರಂಭಿಕ ಸ್ಥಳ','ಸ್ಥಳದ ಮೋಡ್','ಲೈವ್ ಸ್ಥಳ','ಸಿದ್ದಾಪುರ ಟೆಸ್ಟ್','ಸಿದ್ದಾಪುರದ ಪರೀಕ್ಷಾ ಸ್ಥಳ. ಪ್ರಯಾಣವು ಸಿಮ್ಯುಲೇಶನ್ ಆಗಿರುತ್ತದೆ.','GPS ಸ್ಥಳವನ್ನು ಪಡೆಯಲಾಗುತ್ತಿದೆ…','GPS ಲಭ್ಯವಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ ಅಥವಾ ಸಿದ್ದಾಪುರ ಆಯ್ಕೆಮಾಡಿ.','ಲೈವ್ GPS ಬಳಸಲಾಗುತ್ತಿದೆ. ನವೀಕರಿಸಲು ಟ್ಯಾಪ್ ಮಾಡಿ.'] : ['Starting location','Location mode','Live location','Siddapura test','Using the fixed Siddapura test location. Journeys are simulated.','Getting your current GPS location…','GPS unavailable. Tap Live location to retry or choose Siddapura test.','Using live GPS. Tap Live location to refresh.'];
  return <section className="location-mode-picker" aria-label={labels[0]}>
    <div className="location-mode-label">{labels[0]}</div>
    <div className="location-mode-options" role="group" aria-label={labels[1]}>
      <button type="button" aria-pressed={!demo} disabled={locked} onClick={onLive}>
        <LocateFixed size={16} aria-hidden="true"/>{labels[2]}
      </button>
      <button type="button" aria-pressed={demo} disabled={locked || demo} onClick={onDemo}>
        <MapPin size={16} aria-hidden="true"/>{labels[3]}
      </button>
    </div>
    <p role="status">{demo ? labels[4] : pending ? labels[5] : unavailable ? labels[6] : labels[7]}</p>
  </section>;
}
