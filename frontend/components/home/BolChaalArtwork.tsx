import styles from './LanguageSetup.module.css';
import ScenicArtwork from './ScenicArtwork';

export default function BolChaalArtwork({ variant }: { variant: 'language' | 'landmarks' | 'arrival' }) {
  return <>
        <svg className={styles.contours} viewBox="0 0 600 700" preserveAspectRatio="none" aria-hidden="true">
          {Array.from({length:7},(_,i)=><g key={i} fill="none" stroke="#95bb94" strokeWidth="1"><path d={'M-10 '+(25+i*16)+' Q65 '+(70+i*10)+' 94 '+(20+i*12)+' T230 -20'}/><path d={'M610 '+(20+i*20)+' Q530 '+(75+i*12)+' 530 '+(160+i*13)+' T610 '+(270+i*12)}/></g>)}
        </svg>
        <ScenicArtwork variant={variant}/>
        {/* Decorative landmark landscape, independent of the scrollable list. */}
        <svg className={styles.landscape} viewBox="0 0 600 156" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
          <path d="M0 99 Q68 75 144 104 T313 112 T474 88 T600 95 V156 H0Z" fill="#c4d7b8"/>
          <g fill="#91b18a">
            {/* Broad Bengaluru-style rain tree canopy and branching trunk. */}
            <path d="M0 44 Q7 30 24 33 Q29 17 47 24 Q60 10 75 23 Q92 18 101 32 Q120 29 124 43 Q135 47 125 54 Q110 60 90 54 Q76 62 60 55 Q42 63 25 55 Q9 60 0 53Z"/>
            <path d="M56 103 L58 65 L39 47 L43 45 L64 63 L80 44 L85 47 L67 70 L68 103Z"/>
            <path d="M19 88 Q11 76 17 68 Q23 57 30 67 Q39 69 34 82 L30 88 V103 H26 V88Z" opacity=".75"/>
            <path d="M109 90 Q99 83 105 75 Q104 67 113 67 Q122 59 128 71 Q139 74 131 84 L122 90 V107 H118 V90Z" opacity=".75"/>
          </g>
          {variant === 'language' && <>
          {/* Domed civic landmark inspired by Bengaluru architecture. */}
          <g fill="#88a782">
            <path d="M486 109 V68 H600 V109Z"/>
            <path d="M478 68 H600 V74 H478Z"/>
            <path d="M519 109 V55 H568 V109Z"/>
            <path d="M514 55 H573 V61 H514Z"/>
            <path d="M523 49 C523 33 536 29 543 19 C550 29 563 33 563 49Z"/>
            <path d="M520 49 H566 V55 H520Z"/>
            <path d="M541 14 H545 V24 H541Z M543 7 L546 15 H540Z"/>
            <path d="M485 65 V52 H510 V65Z M483 52 Q497 31 512 52Z M496 35 H499 V42 H496Z"/>
            <path d="M574 65 V52 H599 V65Z M572 52 Q586 31 601 52Z M585 35 H588 V42 H585Z"/>
            <path d="M470 109 H600 V114 H470Z"/>
          </g>
          <g fill="#e5eddd">
            {[491,505,580,594].map(x=><path key={x} d={'M'+x+' 88 v-7 a4 4 0 0 1 8 0 v7Z'}/>)}
            {[528,539,550].map(x=><path key={x} d={'M'+x+' 103 v-16 a4 4 0 0 1 8 0 v16Z'}/>)}
            <path d="M539 76 V69 A4 4 0 0 1 547 69 V76Z"/>
          </g>
          </>}
          {variant === 'landmarks' && <>
          <g fill="#88a782">
            <path d="M428 112 V70 H478 V112Z M422 70 L453 51 L484 70Z"/>
            <path d="M490 113 V40 H535 V113Z M486 40 H539 V46 H486Z"/>
            <path d="M547 112 V76 H597 V112Z M543 76 H600 V68 H543Z"/>
            <path d="M550 68 V60 H594 V68Z M556 60 V51 H588 V60Z M562 51 V43 H582 V51Z M570 43 V35 H574 V43Z"/>
          </g>
          <g fill="#e5eddd">
            {[57,73,89].map(y=><g key={y}><rect x="498" y={y} width="9" height="9" rx="1"/><rect x="517" y={y} width="9" height="9" rx="1"/></g>)}
            <path d="M445 112 V91 A8 8 0 0 1 461 91 V112Z M566 112 V91 A8 8 0 0 1 582 91 V112Z"/>
          </g>
          </>}
          {variant === 'arrival' && <>
          <path d="M163 137 C202 112 240 148 277 111 S356 84 404 98 S470 76 515 43" fill="none" stroke="#72996e" strokeWidth="5" strokeLinecap="round" strokeDasharray="8 7"/>
          <g fill="#759b70" stroke="#e5eddd" strokeWidth="3"><circle cx="277" cy="111" r="6"/><circle cx="404" cy="98" r="6"/><circle cx="515" cy="43" r="7"/></g>
          <path d="M515 43 V8" stroke="#759b70" strokeWidth="4" strokeLinecap="round"/>
          <path d="M517 9 H557 L545 21 L557 33 H517Z" fill="#759b70"/>
          <g fill="#9ab88e"><circle cx="579" cy="83" r="18"/><rect x="576" y="93" width="6" height="21"/></g>
          </>}
          <path d="M0 118 Q83 95 167 118 T342 124 T510 104 T600 109 V156 H0Z" fill="#b3cba8"/>
          <path d="M0 140 Q124 112 261 140 T480 127 T600 135 V156 H0Z" fill="#dbe7d0"/>
        </svg>
  </>;
}
