import JSZip from 'jszip';
import { format, addDays, startOfWeek } from 'date-fns';
import {
  ClassDelayMap,
  GeneratedNLSContent,
  NLSProcessingOptions,
  ReflectionSettings,
  NlsColumnMode,
  ScheduleItem,
  SigningDateMode,
} from '../types';
import { extractTextFromDocx, createIntegrationTextPrompt, generateCompetencyIntegration, injectNLSIntoDocx, extractBaseStyles } from './nls-utils';
import {
  computeFileSchedule,
  ComputedFileSchedule,
  isSubjectMatching,
  isSubjectMatch,
  normalizeSubjectName,
  parseIsoDate,
  parseWeekOffset,
} from './schedule-calc';

export type { ScheduleItem };
export { isSubjectMatching, isSubjectMatch, normalizeSubjectName };

export interface HeaderFooterSettings {
  topLeft: string;
  topRight: string;
  bottomLeft: string;
  bottomRight: string;
}

export interface ProcessingOptions {
  weekNumber: string;
  periodNumber: string;
  prepDate: Date;
  schedule: ScheduleItem[];
  subject: string;
  lessonCount: number;
  createScheduleTable?: boolean;
  classOffsets: Record<string, number>;
  headerFooter?: HeaderFooterSettings;
  nlsOptions?: NlsOptions;
  reflection?: ReflectionSettings;
  weekOffset?: number;
  mergePeriods?: boolean;
  selectedClasses?: string[];
  weekStartDate?: Date;
  excludedDates?: string[];
  classDelays?: ClassDelayMap;
  showDelayNoteInTable?: boolean;
}

interface NlsOptions extends NLSProcessingOptions {
  apiKey: string;
  addNlsColumn?: boolean;
  nlsColumnMode?: NlsColumnMode;
}

function escapeXmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Generates the XML for the lesson plan header banner and teaching schedule.
 */
function generateHeaderXml(options: ProcessingOptions, style: { font?: string, size?: string }) {
  const { weekNumber, periodNumber, prepDate, schedule, subject, lessonCount, classOffsets, weekOffset, selectedClasses, weekStartDate, excludedDates, classDelays } = options;

  const fontXml = style.font ? `<w:rFonts w:ascii="${style.font}" w:hAnsi="${style.font}" w:cs="${style.font}"/>` : '';
  const sizeXml = style.size ? `<w:sz w:val="${style.size}"/><w:szCs w:val="${style.size}"/>` : '<w:sz w:val="28"/><w:szCs w:val="28"/>';

  const rawOffset = parseWeekOffset(weekOffset, 0);
  const startOfTargetWeek = weekStartDate
    ? startOfWeek(new Date(weekStartDate), { weekStartsOn: 1 })
    : addDays(startOfWeek(prepDate, { weekStartsOn: 1 }), 7 * (1 + rawOffset));

  const computed = computeFileSchedule({
    baseWeekStart: startOfTargetWeek,
    baseWeekNumber: parseInt(weekNumber, 10) || 1,
    basePPCT: parseInt(periodNumber, 10) || 1,
    lessonCount: lessonCount || 1,
    schedule,
    subject,
    selectedClasses,
    classOffsets,
    excludedDates,
    classDelays,
  });

  const weekDisplay = computed.weekRangeLabel || weekNumber || '';

  // Header Banner at top of each lesson plan: only Tuần (no Ngày soạn per teacher workflow)
  const headerBannerXml = `
    <w:p>
      <w:pPr>
        <w:spacing w:after="80"/>
      </w:pPr>
      <w:r>
        <w:rPr><w:b/>${fontXml}${sizeXml}</w:rPr>
        <w:t>Tuần: ${escapeXmlText(weekDisplay)}</w:t>
      </w:r>
    </w:p>
  `;

  let xml = '';
  if (options.createScheduleTable !== false) {
    xml = headerBannerXml + generateScheduleTableXml(options, style, computed);
  } else {
    const allDates = computed.classes
      .flatMap(c => (c.displayDates && c.displayDates !== 'N/A' ? c.displayDates.split(', ') : []));
    const uniqueDates = Array.from(new Set(allDates)).join(', ');
    const periodText = `Tiết ${computed.periodRangeLabel}.`;
    xml = headerBannerXml
        + '<w:p><w:pPr><w:tabs><w:tab w:val="right" w:leader="none" w:pos="9360"/></w:tabs></w:pPr>'
        + '<w:r><w:rPr><w:b/>' + fontXml + sizeXml + '<w:color w:val="0070C0"/></w:rPr>'
        + '<w:t xml:space="preserve">' + escapeXmlText(periodText) + '   </w:t></w:r>'
        + '<w:r><w:rPr><w:b/>' + fontXml + sizeXml + '<w:color w:val="0070C0"/></w:rPr>'
        + '<w:tab/><w:t>Ngày dạy: ' + escapeXmlText(uniqueDates) + '</w:t></w:r></w:p>'
        + '<w:p><w:r><w:br w:type="textWrapping"/></w:r></w:p>';
  }

  return { xml, earliestTeachingDate: computed.earliestTeachingDate || computed.firstTeachingWeekMonday };
}

function generateReflectionXml(
  settings: ReflectionSettings, 
  style: { font?: string, size?: string }, 
  earliestTeachingDate: Date | null,
  fallbackPrepDate?: Date,
  weekOffset?: number
) {
  if (!settings.enabled) return '';

  const showReflection = settings.showReflection !== false;  // default true
  const showSigningDate = settings.showSigningDate !== false; // default true

  const fontXml = style.font ? `<w:rFonts w:ascii="${style.font}" w:hAnsi="${style.font}" w:cs="${style.font}"/>` : '';
  const sizeXml = style.size ? `<w:sz w:val="${style.size}"/><w:szCs w:val="${style.size}"/>` : '<w:sz w:val="28"/><w:szCs w:val="28"/>';
  const smallSizeXml = style.size ? `<w:sz w:val="${Math.max(20, parseInt(style.size) - 4)}"/><w:szCs w:val="${Math.max(20, parseInt(style.size) - 4)}"/>` : '<w:sz w:val="24"/><w:szCs w:val="24"/>';

  let signingDateStr = `ngày ...... tháng ...... năm ${settings.year || '2026'}`;
  
  const mode: SigningDateMode = settings.signingDateMode || 
    (settings.autoSigningDate === false 
      ? (settings.customSigningDate ? 'custom' : 'blank') 
      : 'auto');

  if (mode === 'custom' && settings.customSigningDate) {
    const parsedCustom = parseIsoDate(settings.customSigningDate);
    if (parsedCustom) {
      signingDateStr = `ngày ${format(parsedCustom, 'dd')} tháng ${format(parsedCustom, 'MM')} năm ${format(parsedCustom, 'yyyy')}`;
    }
  } else if (mode === 'auto_prep_sat') {
    const prepRef = fallbackPrepDate || new Date();
    const prepWeekMonday = startOfWeek(prepRef, { weekStartsOn: 1 });
    const signingDate = addDays(prepWeekMonday, 5);
    signingDateStr = `ngày ${format(signingDate, 'dd')} tháng ${format(signingDate, 'MM')} năm ${format(signingDate, 'yyyy')}`;
  } else if (mode === 'auto') {
    let targetDate = earliestTeachingDate;
    if (!targetDate && fallbackPrepDate) {
      const rawOffset = parseWeekOffset(weekOffset, 0);
      targetDate = addDays(startOfWeek(fallbackPrepDate, { weekStartsOn: 1 }), 7 * (1 + rawOffset));
    } else if (!targetDate) {
      targetDate = addDays(startOfWeek(new Date(), { weekStartsOn: 1 }), 7);
    }

    if (targetDate) {
      const startOfTeachingWeek = startOfWeek(targetDate, { weekStartsOn: 1 });
      const signingDate = addDays(startOfTeachingWeek, -2);
      signingDateStr = `ngày ${format(signingDate, 'dd')} tháng ${format(signingDate, 'MM')} năm ${format(signingDate, 'yyyy')}`;
    }
  }

  // Build reflection content lines
  const dotLine = "..........................................................................................";
  let reflectionXml = '';
  if (showReflection) {
    let linesXml = '';
    for (let i = 0; i < settings.contentLines; i++) {
      linesXml += `
      <w:p>
        <w:pPr><w:jc w:val="both"/></w:pPr>
        <w:r>${fontXml}${sizeXml}<w:t>${dotLine}</w:t></w:r>
      </w:p>`;
    }
    reflectionXml = `
    <w:p><w:pPr><w:jc w:val="both"/></w:pPr></w:p>
    <w:p>
      <w:pPr><w:jc w:val="left"/></w:pPr>
      <w:r>
        <w:rPr><w:b/>${fontXml}${sizeXml}</w:rPr>
        <w:t>${settings.title.toUpperCase()}</w:t>
      </w:r>
    </w:p>
    ${linesXml}`;
  }

  // Build 2-column signature table
  const loc = settings.location || 'Đường Hào';
  const teacher = settings.teacherName || 'Nguyễn Thị A';
  const approverTitleStr = settings.approverTitle === 'TỔ TRƯỞNG KÝ DUYỆT' ? 'Tổ trưởng' : 'Tổ phó';
  const titleLine = settings.approverTitle === 'TỔ TRƯỞNG KÝ DUYỆT' ? 'Tổ trưởng' : 'Tổ phó';
  const dateLine = showSigningDate ? `${loc}, ${signingDateStr}` : '';


  const spaceMode = settings.signatureSpace || 'spacious';
  const trHeight = spaceMode === 'compact' ? 1800 : (spaceMode === 'extra' ? 3400 : 2600);
  const blankLineCount = spaceMode === 'compact' ? 4 : (spaceMode === 'extra' ? 8 : 6);

  let cx = 1500000; // ~4.1 cm default width
  let cy = 750000;  // ~2.0 cm default height
  if (settings.signatureImage) {
    try {
      const clean = settings.signatureImage.replace(/^data:image\/\w+;base64,/, '');
      const binary = atob(clean.slice(0, 50));
      if (binary.length >= 24) {
        const width = ((binary.charCodeAt(16) << 24) |
                      (binary.charCodeAt(17) << 16) |
                      (binary.charCodeAt(18) << 8) |
                      binary.charCodeAt(19)) >>> 0;
        const height = ((binary.charCodeAt(20) << 24) |
                       (binary.charCodeAt(21) << 16) |
                       (binary.charCodeAt(22) << 8) |
                       binary.charCodeAt(23)) >>> 0;
        if (width > 0 && height > 0) {
          const ratio = width / height;
          const maxW = spaceMode === 'compact' ? 1500000 : 1700000;
          const maxH = spaceMode === 'compact' ? 750000 : 900000;
          if (ratio >= maxW / maxH) {
            cx = maxW;
            cy = Math.round(maxW / ratio);
          } else {
            cy = maxH;
            cx = Math.round(maxH * ratio);
          }
        }
      }
    } catch (e) {}
  }

  let blankParasXml = '';
  for (let i = 0; i < blankLineCount; i++) {
    blankParasXml += `
      <w:p>
        <w:pPr>
          <w:jc w:val="center"/>
          <w:spacing w:line="240" w:lineRule="auto"/>
        </w:pPr>
        <w:r><w:rPr>${fontXml}${smallSizeXml}</w:rPr><w:t></w:t></w:r>
      </w:p>`;
  }

  let signatureDrawing = blankParasXml;

  if (settings.signatureImage) {
    signatureDrawing = `
      <w:p>
        <w:pPr><w:jc w:val="center"/><w:spacing w:before="120" w:after="120"/></w:pPr>
        <w:r>
          <w:drawing>
            <wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
              <wp:extent cx="${cx}" cy="${cy}"/>
              <wp:effectExtent l="0" t="0" r="0" b="0"/>
              <wp:docPr id="99999" name="Signature"/>
              <wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>
              <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
                <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                  <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                    <pic:nvPicPr>
                      <pic:cNvPr id="99999" name="signature.png"/>
                      <pic:cNvPicPr/>
                    </pic:nvPicPr>
                    <pic:blipFill>
                      <a:blip r:embed="rIdSig" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>
                      <a:stretch><a:fillRect/></a:stretch>
                    </pic:blipFill>
                    <pic:spPr>
                      <a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>
                      <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
                    </pic:spPr>
                  </pic:pic>
                </a:graphicData>
              </a:graphic>
            </wp:inline>
          </w:drawing>
        </w:r>
      </w:p>
    `;
  }

  const dateSpacer = dateLine ? `
    <w:p>
      <w:pPr><w:jc w:val="center"/></w:pPr>
      <w:r><w:rPr><w:i/>${fontXml}${smallSizeXml}</w:rPr><w:t></w:t></w:r>
    </w:p>
  ` : '';

  const signatureTableXml = `
    <w:p><w:pPr><w:jc w:val="both"/></w:pPr></w:p>
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="5000" w:type="pct"/>
        <w:jc w:val="center"/>
        <w:tblBorders>
          <w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>
          <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>
        </w:tblBorders>
        <w:tblLayout w:type="fixed"/>
      </w:tblPr>
      <w:tblGrid>
        <w:gridCol w:w="4800"/>
        <w:gridCol w:w="4800"/>
      </w:tblGrid>

      <!-- HÀNG 1: TIÊU ĐỀ KÝ DUYỆT -->
      <w:tr>
        <!-- Cột trái: Phê duyệt -->
        <w:tc>
          <w:tcPr><w:tcW w:w="2500" w:type="pct"/><w:vAlign w:val="top"/></w:tcPr>
          ${dateLine ? `
          <w:p>
            <w:pPr><w:jc w:val="center"/></w:pPr>
            <w:r>
              <w:rPr><w:i/>${fontXml}${smallSizeXml}</w:rPr>
              <w:t>${dateLine}</w:t>
            </w:r>
          </w:p>` : ''}
          <w:p>
            <w:pPr><w:jc w:val="center"/></w:pPr>
            <w:r>
              <w:rPr>${fontXml}${smallSizeXml}</w:rPr>
              <w:t>TM tổ chuyên môn phê duyệt</w:t>
            </w:r>
          </w:p>
          <w:p>
            <w:pPr><w:jc w:val="center"/><w:spacing w:after="40"/></w:pPr>
            <w:r>
              <w:rPr><w:b/>${fontXml}${smallSizeXml}</w:rPr>
              <w:t>${titleLine}</w:t>
            </w:r>
          </w:p>
        </w:tc>

        <!-- Cột phải: Giáo viên thực hiện -->
        <w:tc>
          <w:tcPr><w:tcW w:w="2500" w:type="pct"/><w:vAlign w:val="top"/></w:tcPr>
          ${dateSpacer}
          <w:p>
            <w:pPr><w:jc w:val="center"/><w:spacing w:after="40"/></w:pPr>
            <w:r>
              <w:rPr><w:b/>${fontXml}${smallSizeXml}</w:rPr>
              <w:t>GIÁO VIÊN THỰC HIỆN</w:t>
            </w:r>
          </w:p>
          <w:p>
            <w:pPr><w:jc w:val="center"/></w:pPr>
            <w:r>
              <w:rPr>${fontXml}${smallSizeXml}</w:rPr>
              <w:t></w:t>
            </w:r>
          </w:p>
        </w:tc>
      </w:tr>

      <!-- HÀNG 2: CHỮ KÝ (ẢNH HOẶC KHOẢNG TRỐNG KÝ TAY RỘNG RÃI) -->
      <w:tr>
        <w:trPr>
          <w:trHeight w:val="${trHeight}" w:hRule="atLeast"/>
        </w:trPr>

        <!-- Cột trái: Khoảng trống ký tay người ký duyệt -->
        <w:tc>
          <w:tcPr><w:tcW w:w="2500" w:type="pct"/><w:vAlign w:val="center"/></w:tcPr>
          ${blankParasXml}
        </w:tc>

        <!-- Cột phải: Chữ ký giáo viên thực hiện / soạn bài -->
        <w:tc>
          <w:tcPr><w:tcW w:w="2500" w:type="pct"/><w:vAlign w:val="center"/></w:tcPr>
          ${signatureDrawing}
        </w:tc>
      </w:tr>

      <!-- HÀNG 3: HỌ VÀ TÊN (CĂN BẰNG NHAU 100%) -->
      <w:tr>
        <!-- Cột trái: Tên tổ trưởng/tổ phó -->
        <w:tc>
          <w:tcPr><w:tcW w:w="2500" w:type="pct"/><w:vAlign w:val="bottom"/></w:tcPr>
          <w:p>
            <w:pPr><w:jc w:val="center"/><w:spacing w:before="120"/></w:pPr>
            <w:r>
              <w:rPr><w:b/>${fontXml}${smallSizeXml}</w:rPr>
              <w:t>${settings.approverName}</w:t>
            </w:r>
          </w:p>
        </w:tc>

        <!-- Cột phải: Tên giáo viên -->
        <w:tc>
          <w:tcPr><w:tcW w:w="2500" w:type="pct"/><w:vAlign w:val="bottom"/></w:tcPr>
          <w:p>
            <w:pPr><w:jc w:val="center"/><w:spacing w:before="120"/></w:pPr>
            <w:r>
              <w:rPr><w:b/>${fontXml}${smallSizeXml}</w:rPr>
              <w:t>${teacher}</w:t>
            </w:r>
          </w:p>
        </w:tc>
      </w:tr>
    </w:tbl>
  `;

  return `
    ${reflectionXml}
    ${signatureTableXml}
  `;
}


function generateHeaderFooterXmls(settings: HeaderFooterSettings) {
  const headerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:p>
        <w:pPr>
          <w:pBdr>
            <w:bottom w:val="single" w:sz="6" w:space="1" w:color="0000FF"/>
          </w:pBdr>
          <w:tabs><w:tab w:val="right" w:pos="9000"/></w:tabs>
          <w:jc w:val="both"/>
        </w:pPr>
        <w:r>
          <w:rPr>
            <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
            <w:i/><w:iCs/>
            <w:color w:val="0000FF"/>
            <w:sz w:val="26"/><w:szCs w:val="26"/>
          </w:rPr>
          <w:t xml:space="preserve">${settings.topLeft || ''}</w:t>
        </w:r>
        <w:r>
          <w:tab/>
          <w:rPr>
            <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
            <w:i/><w:iCs/>
            <w:color w:val="0000FF"/>
            <w:sz w:val="26"/><w:szCs w:val="26"/>
          </w:rPr>
          <w:t xml:space="preserve">${settings.topRight || ''}</w:t>
        </w:r>
      </w:p>
    </w:hdr>`;

  const footerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:p>
        <w:pPr>
          <w:pBdr>
            <w:top w:val="single" w:sz="6" w:space="1" w:color="0000FF"/>
          </w:pBdr>
          <w:tabs>
            <w:tab w:val="center" w:pos="4500"/>
            <w:tab w:val="right" w:pos="9000"/>
          </w:tabs>
          <w:jc w:val="both"/>
        </w:pPr>
        <w:r>
          <w:rPr>
            <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
            <w:i/><w:iCs/>
            <w:color w:val="0000FF"/>
            <w:sz w:val="26"/><w:szCs w:val="26"/>
          </w:rPr>
          <w:t xml:space="preserve">${settings.bottomLeft || ''}</w:t>
        </w:r>
        <w:r>
          <w:tab/>
          <w:rPr>
            <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
            <w:i/><w:iCs/>
            <w:color w:val="0000FF"/>
            <w:sz w:val="26"/><w:szCs w:val="26"/>
          </w:rPr>
          <w:fldSimple w:instr=" PAGE "/>
        </w:r>
        <w:r>
          <w:tab/>
          <w:rPr>
            <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
            <w:i/><w:iCs/>
            <w:color w:val="0000FF"/>
            <w:sz w:val="26"/><w:szCs w:val="26"/>
          </w:rPr>
          <w:t xml:space="preserve">${settings.bottomRight || ''}</w:t>
        </w:r>
      </w:p>
    </w:ftr>`;

  return { headerXml, footerXml };
}

export async function applyHeaderFooterToZip(zip: JSZip, settings: HeaderFooterSettings): Promise<void> {
  const hasHeaderContent = !!(settings.topLeft || settings.topRight);
  const hasFooterContent = !!(settings.bottomLeft || settings.bottomRight);

  if (!hasHeaderContent && !hasFooterContent) return;

  const { headerXml, footerXml } = generateHeaderFooterXmls(settings);

  // 1. Manage header & footer files in zip
  const files = Object.keys(zip.files);
  const existingHeaders = files.filter(f => f.startsWith('word/header'));
  const existingFooters = files.filter(f => f.startsWith('word/footer'));

  if (hasHeaderContent) {
    if (existingHeaders.length > 0) {
      existingHeaders.forEach(fileName => zip.file(fileName, headerXml));
    } else {
      zip.file('word/header1.xml', headerXml);
    }
  }

  if (hasFooterContent) {
    if (existingFooters.length > 0) {
      existingFooters.forEach(fileName => zip.file(fileName, footerXml));
    } else {
      zip.file('word/footer1.xml', footerXml);
    }
  }

  const allHeaderFiles = Object.keys(zip.files).filter(f => f.startsWith('word/header'));
  const allFooterFiles = Object.keys(zip.files).filter(f => f.startsWith('word/footer'));

  // 2. Ensure [Content_Types].xml has overrides
  const contentTypesPath = '[Content_Types].xml';
  let contentTypesXml = await zip.file(contentTypesPath)?.async('string');
  if (contentTypesXml) {
    let ctModified = false;
    for (const hf of allHeaderFiles) {
      const partName = '/' + hf;
      if (!contentTypesXml.includes(partName)) {
        const override = `<Override PartName="${partName}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>`;
        contentTypesXml = contentTypesXml.replace('</Types>', `${override}</Types>`);
        ctModified = true;
      }
    }
    for (const ff of allFooterFiles) {
      const partName = '/' + ff;
      if (!contentTypesXml.includes(partName)) {
        const override = `<Override PartName="${partName}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>`;
        contentTypesXml = contentTypesXml.replace('</Types>', `${override}</Types>`);
        ctModified = true;
      }
    }
    if (ctModified) {
      zip.file(contentTypesPath, contentTypesXml);
    }
  }

  // 3. Ensure word/_rels/document.xml.rels has relationships
  const relsPath = 'word/_rels/document.xml.rels';
  let relsXml = await zip.file(relsPath)?.async('string');
  let headerRId = 'rIdHeaderCustom';
  let footerRId = 'rIdFooterCustom';

  if (relsXml) {
    let relsModified = false;

    if (hasHeaderContent) {
      const hdrRelMatch = relsXml.match(/<Relationship[^>]+Type="[^"]*relationships\/header"[^>]*>/i);
      if (hdrRelMatch) {
        const idMatch = hdrRelMatch[0].match(/Id="([^"]+)"/i);
        if (idMatch) headerRId = idMatch[1];
      } else {
        const primaryHeader = allHeaderFiles[0] ? allHeaderFiles[0].replace('word/', '') : 'header1.xml';
        const relNode = `<Relationship Id="${headerRId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="${primaryHeader}"/>`;
        relsXml = relsXml.replace('</Relationships>', `${relNode}</Relationships>`);
        relsModified = true;
      }
    }

    if (hasFooterContent) {
      const ftrRelMatch = relsXml.match(/<Relationship[^>]+Type="[^"]*relationships\/footer"[^>]*>/i);
      if (ftrRelMatch) {
        const idMatch = ftrRelMatch[0].match(/Id="([^"]+)"/i);
        if (idMatch) footerRId = idMatch[1];
      } else {
        const primaryFooter = allFooterFiles[0] ? allFooterFiles[0].replace('word/', '') : 'footer1.xml';
        const relNode = `<Relationship Id="${footerRId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="${primaryFooter}"/>`;
        relsXml = relsXml.replace('</Relationships>', `${relNode}</Relationships>`);
        relsModified = true;
      }
    }

    if (relsModified) {
      zip.file(relsPath, relsXml);
    }
  }

  // 4. Update word/document.xml to reference headers and footers in all w:sectPr
  const documentXmlPath = 'word/document.xml';
  let docXml = await zip.file(documentXmlPath)?.async('string');
  if (docXml) {
    docXml = ensureDocumentNamespaces(docXml, [
      { prefix: 'xmlns:r', uri: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships' },
    ]);

    if (docXml.includes('<w:sectPr')) {
      docXml = docXml.replace(/<w:sectPr([^>]*)>([\s\S]*?)<\/w:sectPr>/g, (_match, attrs, inner) => {
        let newInner = inner;

        if (hasHeaderContent) {
          if (newInner.includes('headerReference')) {
            newInner = newInner.replace(/<w:headerReference[^>]*w:type="default"[^>]*\/>/gi, 
              `<w:headerReference w:type="default" r:id="${headerRId}"/>`);
            newInner = newInner.replace(/<w:headerReference[^>]*w:type="first"[^>]*\/>/gi, 
              `<w:headerReference w:type="first" r:id="${headerRId}"/>`);
          } else {
            newInner = `<w:headerReference w:type="default" r:id="${headerRId}"/>` + newInner;
          }

          if (newInner.includes('<w:titlePg') && !newInner.includes('w:type="first"')) {
            newInner = `<w:headerReference w:type="first" r:id="${headerRId}"/>` + newInner;
          }
        }

        if (hasFooterContent) {
          if (newInner.includes('footerReference')) {
            newInner = newInner.replace(/<w:footerReference[^>]*w:type="default"[^>]*\/>/gi, 
              `<w:footerReference w:type="default" r:id="${footerRId}"/>`);
            newInner = newInner.replace(/<w:footerReference[^>]*w:type="first"[^>]*\/>/gi, 
              `<w:footerReference w:type="first" r:id="${footerRId}"/>`);
          } else {
            const selfCloseHdrEnd = newInner.lastIndexOf('w:headerReference');
            if (selfCloseHdrEnd !== -1) {
              const tagClose = newInner.indexOf('/>', selfCloseHdrEnd);
              if (tagClose !== -1) {
                newInner = newInner.substring(0, tagClose + 2) + `<w:footerReference w:type="default" r:id="${footerRId}"/>` + newInner.substring(tagClose + 2);
              } else {
                newInner = `<w:footerReference w:type="default" r:id="${footerRId}"/>` + newInner;
              }
            } else {
              newInner = `<w:footerReference w:type="default" r:id="${footerRId}"/>` + newInner;
            }
          }

          if (newInner.includes('<w:titlePg') && !newInner.includes('w:type="first"')) {
            newInner = `<w:footerReference w:type="first" r:id="${footerRId}"/>` + newInner;
          }
        }

        return `<w:sectPr${attrs}>${newInner}</w:sectPr>`;
      });
    } else {
      let refs = '';
      if (hasHeaderContent) refs += `<w:headerReference w:type="default" r:id="${headerRId}"/>`;
      if (hasFooterContent) refs += `<w:footerReference w:type="default" r:id="${footerRId}"/>`;
      const sectPr = `<w:sectPr>${refs}</w:sectPr>`;
      docXml = docXml.replace('</w:body>', `${sectPr}</w:body>`);
    }

    zip.file(documentXmlPath, docXml);
  }
}

/**
 * Extract plain text from a Word XML paragraph/table node string.
 * Works on raw XML strings — avoids browser DOMParser namespace issues.
 */
function extractTextFromXmlNode(nodeXml: string): string {
  const texts: string[] = [];
  const regex = /<w:t[^>]*>([^<]*)<\/w:t>/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(nodeXml)) !== null) {
    texts.push(m[1]);
  }
  return texts.join('').normalize('NFC').replace(/[\s\u200B\uFEFF]+/g, ' ').trim().toLowerCase();
}

/**
 * Merge multi-period lesson plan into a single continuous flow.
 * Operates on the raw XML string to avoid browser DOMParser namespace problems.
 *
 * Logic:
 * - Remove all "Tiết X" labels
 * - For Tiết 2+: delete "Hoạt động 1: Mở đầu/Khởi động" and all its content
 *                delete the "Hoạt động 2: Hình thành kiến thức" heading (keep content after)
 * - Keep only the LAST period's "Hướng dẫn về nhà"
 * - Renumber ALL top-level activity headings sequentially across all periods
 */
function mergePeriodsByString(xml: string): string {
  // ── Step 1: Split body into top-level nodes ──────────────────────────────
  const bodyMatch = xml.match(/(<w:body[^>]*>)([\s\S]*?)(<\/w:body>)/);
  if (!bodyMatch) return xml;

  const beforeBody = xml.substring(0, xml.indexOf(bodyMatch[0]));
  const bodyOpen   = bodyMatch[1];
  const bodyContent = bodyMatch[2];
  const bodyClose  = bodyMatch[3];
  const afterBody  = xml.substring(xml.indexOf(bodyMatch[0]) + bodyMatch[0].length);

  const nodes: string[] = [];
  let pos = 0;
  const bodyLen = bodyContent.length;

  while (pos < bodyLen) {
    const nextOpen = bodyContent.indexOf('<', pos);
    if (nextOpen === -1) break;
    if (bodyContent[nextOpen + 1] === '/' || bodyContent[nextOpen + 1] === '?') {
      pos = bodyContent.indexOf('>', nextOpen) + 1;
      continue;
    }
    const tagMatch = bodyContent.substring(nextOpen).match(/^<(w:p|w:tbl|w:sectPr)[\s>]/);
    if (!tagMatch) {
      pos = bodyContent.indexOf('>', nextOpen) + 1;
      if (pos <= 0) break;
      continue;
    }
    const tagName = tagMatch[1];
    let depth = 0, scanPos = nextOpen, nodeEnd = -1;
    while (scanPos < bodyLen) {
      const lt = bodyContent.indexOf('<', scanPos);
      if (lt === -1) break;
      const gt = bodyContent.indexOf('>', lt);
      if (gt === -1) break;
      const tag = bodyContent.substring(lt + 1, gt + 1);
      const isSelfClose = tag.endsWith('/>');
      const isClose = tag.startsWith('/');
      const thisTag = tag.replace(/^\//, '').split(/[\s>/]/)[0];
      if (!isSelfClose) {
        if (!isClose && thisTag === tagName) depth++;
        if (isClose && thisTag === tagName) { depth--; if (depth === 0) { nodeEnd = gt + 1; break; } }
      }
      scanPos = gt + 1;
    }
    if (nodeEnd === -1) break;
    nodes.push(bodyContent.substring(nextOpen, nodeEnd));
    pos = nodeEnd;
  }

  // Helper: get plain text from a node's XML string
  const getText = (nodeXml: string): string => {
    const texts: string[] = [];
    const re = /<w:t[^>]*>([^<]*)<\/w:t>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(nodeXml)) !== null) texts.push(m[1]);
    return texts.join('').normalize('NFC').replace(/[\s\u200B\uFEFF]+/g, ' ').trim().toLowerCase();
  };

  // Helper: is this a top-level activity heading "N. Hoạt động N: ..."?
  const isTopActivity = (t: string) =>
    /^\d+\s*\.\s*ho[ạa]t\s*đ[ộo]ng\s*\d+/i.test(t);

  // Helper: is this the "Hoạt động 1: Mở đầu / Khởi động" heading?
  const isKhoiDong = (t: string) =>
    /^\d+\s*\.\s*ho[ạa]t\s*đ[ộo]ng\s*1/i.test(t) &&
    (t.includes('mở đầu') || t.includes('khởi động') || t.includes('mo dau') || /ho[ạa]t\s*đ[ộo]ng\s*1/i.test(t));

  // Helper: is this the "Hoạt động 2: Hình thành kiến thức" heading?
  const isHTKT = (t: string) =>
    /^\d+\s*\.\s*ho[ạa]t\s*đ[ộo]ng\s*\d+/i.test(t) &&
    t.includes('hình thành kiến thức');

  // ── Step 2: State machine ─────────────────────────────────────────────────
  let tierCount      = 0;
  let deleteMode: 'NONE' | 'VENHA' | 'KHOIDONG' = 'NONE';
  let venhaBuffer: string[] = [];
  let activityCounter = 1; // global counter across all periods
  const outputNodes: string[] = [];

  for (const node of nodes) {
    const text = getText(node);

    // ── "Tiết X" label ──
    if (/^ti[ếe]t\s*\d+/i.test(text) && text.length < 80) {
      tierCount++;
      if (tierCount > 1) {
        // Discard previous period's "về nhà" and enter KHOIDONG
        venhaBuffer = [];
        deleteMode = 'KHOIDONG';
      }
      // Always skip the "Tiết X" label itself
      continue;
    }

    // ── "Hướng dẫn về nhà" ── (only in NONE mode)
    if (deleteMode === 'NONE' &&
        (text.includes('tự học ở nhà') || text.includes('hướng dẫn về nhà') ||
         (text.includes('hướng dẫn') && text.includes('nhà')))) {
      deleteMode = 'VENHA';
      venhaBuffer = [node];
      continue;
    }

    // ── Collect VENHA buffer ──
    if (deleteMode === 'VENHA') {
      venhaBuffer.push(node);
      continue;
    }

    // ── KHOIDONG: delete Mở đầu section and its content ──
    if (deleteMode === 'KHOIDONG') {
      // Exit KHOIDONG when we reach "Hoạt động 2: Hình thành kiến thức"
      if (isHTKT(text)) {
        deleteMode = 'NONE';
        // Skip the HTKT heading itself (it's already in Tiết 1), continue to keep content below
      }
      // Always delete nodes while in KHOIDONG (including HTKT heading)
      continue;
    }

    // ── NONE mode: keep node, but renumber top-level activity headings ──
    if (isTopActivity(text)) {
      const myCounter = activityCounter;
      activityCounter++;
      // Replace the leading "N." and "Hoạt động N" in the XML
      const updatedNode = node.replace(
        /(<w:t[^>]*>)([\s\S]*?)(<\/w:t>)/gi,
        (_match: string, open: string, content: string, close: string) => {
          // Replace "N. Hoạt động N" pattern
          const newContent = content.replace(
            /(\d+)\s*\.\s*(Ho[ạa]t\s*đ[ộo]ng)\s*\d+/gi,
            (_m: string, _n: string, actWord: string) => `${myCounter}. ${actWord} ${myCounter}`
          );
          return open + newContent + close;
        }
      );
      outputNodes.push(updatedNode);
      continue;
    }

    outputNodes.push(node);
  }

  // Keep the last period's "về nhà" section
  for (const n of venhaBuffer) outputNodes.push(n);

  return beforeBody + bodyOpen + outputNodes.join('') + bodyClose + afterBody;
}

function generateScheduleTableXml(
  options: ProcessingOptions,
  style: { font?: string; size?: string },
  precomputed?: ComputedFileSchedule
) {
  const { schedule, prepDate, classOffsets, weekOffset = 0, weekNumber, lessonCount = 1, weekStartDate, selectedClasses, subject, excludedDates, classDelays, showDelayNoteInTable } = options;

  const fontXml = style.font ? `<w:rFonts w:ascii="${style.font}" w:hAnsi="${style.font}" w:cs="${style.font}"/>` : '';
  const sizeXml = style.size ? `<w:sz w:val="${style.size}"/><w:szCs w:val="${style.size}"/>` : '<w:sz w:val="24"/><w:szCs w:val="24"/>';

  const wTcPr = (width: number, vMerge: 'restart' | 'continue' | null = null, gridSpan: number | null = null) => {
    let xml = `<w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:vAlign w:val="center"/>`;
    if (gridSpan) xml += `<w:gridSpan w:val="${gridSpan}"/>`;
    if (vMerge) xml += `<w:vMerge w:val="${vMerge}"/>`;
    xml += `</w:tcPr>`;
    return xml;
  };

  const wP = (text: string, bold = false, color = 'auto') => `
    <w:p>
      <w:pPr><w:jc w:val="center"/></w:pPr>
      <w:r>
        <w:rPr>${bold ? '<w:b/>' : ''}<w:color w:val="${color}"/>${fontXml}${sizeXml}</w:rPr>
        <w:t>${escapeXmlText(text)}</w:t>
      </w:r>
    </w:p>
  `;

  const wSubNoteP = (text: string, color: string) => `
    <w:p>
      <w:pPr><w:jc w:val="center"/></w:pPr>
      <w:r>
        <w:rPr><w:i/><w:color w:val="${color}"/>${fontXml}<w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>
        <w:t>${escapeXmlText(text)}</w:t>
      </w:r>
    </w:p>
  `;

  const rawOffset = parseWeekOffset(weekOffset, 0);
  const weekStart = weekStartDate
    ? startOfWeek(new Date(weekStartDate), { weekStartsOn: 1 })
    : addDays(startOfWeek(new Date(prepDate || new Date()), { weekStartsOn: 1 }), 7 * (1 + rawOffset));

  const baseWeek = parseInt(weekNumber, 10) || 1;
  const basePPCT = parseInt(options.periodNumber, 10) || 1;

  const computed = precomputed || computeFileSchedule({
    baseWeekStart: weekStart,
    baseWeekNumber: baseWeek,
    basePPCT,
    lessonCount,
    schedule,
    subject,
    selectedClasses,
    classOffsets,
    excludedDates,
    classDelays,
  });

  let rowsXml = '';

  if (computed.hasSchedule && computed.classes.length > 0) {
    for (const cls of computed.classes) {
      const totalRows = cls.sessions.length;
      const getNoteKey = (s: typeof cls.sessions[number]) =>
        `w${s.weekNum}-${s.isMakeup ? 'makeup' : 'reg'}`;

      cls.sessions.forEach((session, index) => {
        const isFirstOfClass = index === 0;
        const classMerge: 'restart' | 'continue' | null =
          totalRows > 1 ? (isFirstOfClass ? 'restart' : 'continue') : null;

        const curKey = getNoteKey(session);
        const prevSame = index > 0 && getNoteKey(cls.sessions[index - 1]) === curKey;
        const nextSame = index + 1 < totalRows && getNoteKey(cls.sessions[index + 1]) === curKey;
        const weekMerge: 'restart' | 'continue' | null =
          prevSame ? 'continue' : (nextSame ? 'restart' : null);

        let noteCellXml = '<w:p/>';
        if (!prevSame) {
          noteCellXml = wP(`Tuần ${session.weekNum}`, true, 'FF0000');
          if (session.isMakeup) {
            noteCellXml += wSubNoteP('(Dạy bù)', '0070C0');
          }
          if (isFirstOfClass && showDelayNoteInTable && cls.delayedPeriods > 0) {
            noteCellXml += wSubNoteP(`(Chậm ${cls.delayedPeriods} tiết)`, 'B45309');
          }
        }

        rowsXml += `
          <w:tr>
            <w:tc>${wTcPr(1000, classMerge)} ${isFirstOfClass ? wP(cls.className, true) : '<w:p/>'}</w:tc>
            <w:tc>${wTcPr(1500)} ${wP(session.dayLabel, true)}</w:tc>
            <w:tc>${wTcPr(2000)} ${wP(session.dateStr)}</w:tc>
            <w:tc>${wTcPr(1500)} ${wP(String(session.ppctNum))}</w:tc>
            <w:tc>${wTcPr(1500)} ${wP(session.tkbLabel)}</w:tc>
            <w:tc>${wTcPr(1500, weekMerge)} ${noteCellXml}</w:tc>
          </w:tr>
        `;
      });
    }
  } else {
    // Dự phòng: khi TKB trống hoặc chưa khớp, vẫn tạo bảng lịch dạy chuẩn theo tuần và tiết của giáo án
    const targetClasses = (selectedClasses && selectedClasses.length > 0)
      ? selectedClasses
      : ((classOffsets && Object.keys(classOffsets).length > 0) ? Object.keys(classOffsets) : ['9A']);

    targetClasses.forEach(className => {
      for (let i = 0; i < lessonCount; i++) {
        const ppctNum = basePPCT + i;
        const itemDate = addDays(weekStart, i);
        const dateStr = format(itemDate, 'dd/MM/yyyy');
        const dayOfWeek = itemDate.getDay();
        const thuStr = dayOfWeek === 0 ? 'Chủ nhật' : `Thứ ${dayOfWeek + 1}`;
        const isFirstOfClass = i === 0;
        const classMerge: 'restart' | 'continue' | null =
          lessonCount > 1 ? (isFirstOfClass ? 'restart' : 'continue') : null;
        const tuanStr = isFirstOfClass ? `Tuần ${baseWeek}` : '';

        rowsXml += `
          <w:tr>
            <w:tc>${wTcPr(1000, classMerge)} ${isFirstOfClass ? wP(className, true) : '<w:p/>'}</w:tc>
            <w:tc>${wTcPr(1500)} ${wP(thuStr, true)}</w:tc>
            <w:tc>${wTcPr(2000)} ${wP(dateStr)}</w:tc>
            <w:tc>${wTcPr(1500)} ${wP(ppctNum.toString())}</w:tc>
            <w:tc>${wTcPr(1500)} ${wP((i + 1).toString())}</w:tc>
            <w:tc>${wTcPr(1500, classMerge)} ${isFirstOfClass ? wP(tuanStr, true, 'FF0000') : '<w:p/>'}</w:tc>
          </w:tr>
        `;
      }
    });
  }

  return `
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr></w:p>
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="9000" w:type="dxa"/>
        <w:jc w:val="center"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/>
          <w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/>
          <w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/>
          <w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/>
        </w:tblBorders>
      </w:tblPr>
      <w:tblGrid>
        <w:gridCol w:w="1000"/>
        <w:gridCol w:w="1500"/>
        <w:gridCol w:w="2000"/>
        <w:gridCol w:w="1500"/>
        <w:gridCol w:w="1500"/>
        <w:gridCol w:w="1500"/>
      </w:tblGrid>
      <w:tr>
        <w:tc>${wTcPr(1000, 'restart')} ${wP('Lớp', true)}</w:tc>
        <w:tc>${wTcPr(3500, null, 2)} ${wP('Ngày dạy', true)}</w:tc>
        <w:tc>${wTcPr(1500, 'restart')} ${wP('Tiết (KHGD)', true)}</w:tc>
        <w:tc>${wTcPr(1500, 'restart')} ${wP('Tiết(TKB)', true)}</w:tc>
        <w:tc>${wTcPr(1500, 'restart')} ${wP('Ghi chú', true)}</w:tc>
      </w:tr>
      <w:tr>
        <w:tc>${wTcPr(1000, 'continue')} <w:p/></w:tc>
        <w:tc>${wTcPr(1500)} ${wP('Thứ', true)}</w:tc>
        <w:tc>${wTcPr(2000)} ${wP('Ngày', true)}</w:tc>
        <w:tc>${wTcPr(1500, 'continue')} <w:p/></w:tc>
        <w:tc>${wTcPr(1500, 'continue')} <w:p/></w:tc>
        <w:tc>${wTcPr(1500, 'continue')} <w:p/></w:tc>
      </w:tr>
      ${rowsXml}
    </w:tbl>
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr></w:p>
  `;
}

interface BodyXmlNode {
  tag: string;
  xml: string;
  text: string;
  norm: string;
  hasMedia: boolean;
  isEmpty: boolean;
}

function stripVietnameseAccents(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[\s\u00A0\u200B\uFEFF]+/g, ' ')
    .trim();
}

function splitTopLevelBodyNodes(bodyContent: string): BodyXmlNode[] {
  const nodes: BodyXmlNode[] = [];
  const len = bodyContent.length;
  let pos = 0;

  while (pos < len) {
    const lt = bodyContent.indexOf('<', pos);
    if (lt === -1) break;

    if (bodyContent.startsWith('<!--', lt)) {
      const endComment = bodyContent.indexOf('-->', lt + 4);
      pos = endComment === -1 ? len : endComment + 3;
      continue;
    }

    const gt = bodyContent.indexOf('>', lt);
    if (gt === -1) break;

    const rawTag = bodyContent.slice(lt, gt + 1);
    if (rawTag.startsWith('<?') || rawTag.startsWith('<!') || rawTag.startsWith('</')) {
      pos = gt + 1;
      continue;
    }

    const tagNameMatch = rawTag.match(/^<([^\s/>]+)/);
    if (!tagNameMatch) {
      pos = gt + 1;
      continue;
    }
    const tagName = tagNameMatch[1];

    let nodeEnd = gt + 1;
    if (!rawTag.endsWith('/>')) {
      let depth = 1;
      let cur = gt + 1;
      while (cur < len && depth > 0) {
        const nlt = bodyContent.indexOf('<', cur);
        if (nlt === -1) {
          cur = len;
          break;
        }
        if (bodyContent.startsWith('<!--', nlt)) {
          const endComment = bodyContent.indexOf('-->', nlt + 4);
          cur = endComment === -1 ? len : endComment + 3;
          continue;
        }
        const ngt = bodyContent.indexOf('>', nlt);
        if (ngt === -1) {
          cur = len;
          break;
        }
        const innerTag = bodyContent.slice(nlt, ngt + 1);
        if (!innerTag.startsWith('<?') && !innerTag.startsWith('<!') && !innerTag.endsWith('/>')) {
          if (innerTag.startsWith('</')) {
            const closeName = innerTag.slice(2, -1).split(/[\s>]/)[0];
            if (closeName === tagName) depth--;
          } else {
            const openName = innerTag.slice(1, -1).split(/[\s>]/)[0];
            if (openName === tagName) depth++;
          }
        }
        cur = ngt + 1;
      }
      nodeEnd = cur;
    }

    const xml = bodyContent.slice(lt, nodeEnd);
    const text = xml
      .replace(/<\/(?:w:tc|w:tr|w:p)>|<w:(?:br|tab)\b[^>]*\/>/g, ' ')
      .replace(/<[^>]+>/g, '')
      .normalize('NFC')
      .replace(/[\s\u00A0\u200B\uFEFF]+/g, ' ')
      .trim();
    const hasMedia = /<(?:w:drawing|w:pict|w:object|v:shape|a:blip)\b/.test(xml);
    nodes.push({
      tag: tagName,
      xml,
      text,
      norm: stripVietnameseAccents(text),
      hasMedia,
      isEmpty: text === '' && !hasMedia,
    });
    pos = nodeEnd;
  }

  return nodes;
}

function isIgnorableEmptyOrMeta(node: BodyXmlNode): boolean {
  return (
    node.isEmpty ||
    node.tag === 'w:bookmarkStart' ||
    node.tag === 'w:bookmarkEnd' ||
    node.tag === 'w:proofErr'
  );
}

function isLessonContentNode(node: BodyXmlNode): boolean {
  if (node.tag === 'w:tbl') {
    if (node.norm.length > 700) return true;
    return /\b(hoat dong cua|du kien san pham|nhiem vu|buoc 1|muc tieu|phu luc|bang tong hop|nang luc so|thiet bi day hoc|hoc lieu)\b/.test(
      node.norm
    );
  }
  if (node.tag === 'w:p') {
    if (node.norm.length > 260 || node.norm.includes('|')) return true;
    return /^(?:[ivx\d]+\s*[.)\-:]?\s*)?(?:hoat dong \d|muc tieu|tien trinh day hoc|huong dan ve nha|tu hoc o nha|bai tap ve nha|phu luc|bang tong hop|cung co|dan do|luyen tap|van dung|hinh thanh kien thuc|mo dau|khoi dong)\b/.test(
      node.norm
    );
  }
  return false;
}

function isSignatureAnchor(node: BodyXmlNode): boolean {
  if (isLessonContentNode(node) || node.norm.length > 700) return false;
  return (
    /\b(ky\s*duyet|phe\s*duyet|duyet\s*cua\s*(?:to|bgh|ban\s*giam\s*hieu|hieu\s*truong)|xac\s*nhan\s*cua\s*(?:to|bgh|ban\s*giam\s*hieu)|tm\s*to\s*chuyen\s*mon|to\s*chuyen\s*mon\s*(?:ky\s*)?(?:phe\s*)?duyet|ban\s*giam\s*hieu\s*(?:ky\s*)?(?:phe\s*)?duyet|bgh\s*(?:ky\s*)?duyet)\b/.test(
      node.norm
    ) ||
    /\b(to\s*truong|to\s*pho|ttcm|tpcm|hieu\s*truong|pho\s*hieu\s*truong|hieu\s*pho)\b/.test(node.norm) ||
    /\b(giao\s*vien\s*(?:thuc\s*hien|soan|giang\s*day|bo\s*mon|day)|gv\s*(?:thuc\s*hien|soan|giang\s*day|bo\s*mon)|nguoi\s*soan|nguoi\s*lap\s*(?:ke\s*hoach|giao\s*an))\b/.test(
      node.norm
    ) ||
    /\(\s*ky(?:\s*[,&]\s*|\s+va\s+)?(?:ghi\s*ro\s*ho\s*ten|ten|dong\s*dau)?\s*\)/.test(node.norm)
  );
}

function isReflectionOrCommentAnchor(node: BodyXmlNode): boolean {
  if (isLessonContentNode(node) || node.norm.length > 700) return false;
  return (
    /\b(rut\s*kinh\s*nghiem|kinh\s*nghiem\s*rut\s*ra|tu\s*rut\s*kinh\s*nghiem)\b/.test(node.norm) ||
    /^(?:[ivx\d]+\s*[.)\-:]?\s*)?(?:nhan\s*xet|danh\s*gia\s*[,/\-&]\s*nhan\s*xet|gop\s*y\s*[,/\-&]?\s*nhan\s*xet|y\s*kien\s*(?:nhan\s*xet|gop\s*y|cua\s*(?:to|bgh|ban\s*giam\s*hieu))|dieu\s*chinh\s*(?:va\s*bo\s*sung\s*)?sau\s*(?:tiet|bai)\s*day|bo\s*sung\s*[,/\-&]?\s*dieu\s*chinh\s*sau\s*(?:tiet|bai)\s*day)\b/.test(
      node.norm
    ) ||
    /\bnhan\s*xet\s*(?:[,/\-&]\s*(?:danh\s*gia|gop\s*y|rut\s*kinh\s*nghiem)\s*)?(?:cua\s*(?:to\s*(?:chuyen\s*mon|truong|pho)|bgh|ban\s*giam\s*hieu|hieu\s*truong)|sau\s*(?:tiet|bai)\s*day)\b/.test(
      node.norm
    ) ||
    /\b(?:dieu\s*chinh|bo\s*sung)\s*(?:sau\s*(?:tiet|bai)\s*day)\b/.test(node.norm)
  );
}

function isDateLocationLine(node: BodyXmlNode): boolean {
  return (
    node.tag === 'w:p' &&
    node.norm.length <= 120 &&
    /ngay\s*(?:\d{1,2}|\.{2,}|…+)\s*thang\s*(?:\d{1,2}|\.{2,}|…+)\s*nam\s*(?:\d{2,4}|\.{2,}|…+)/.test(
      node.norm
    )
  );
}

function isBlankRuleOrDotsLine(node: BodyXmlNode): boolean {
  if (node.hasMedia || node.text === '') return false;
  const nonRuleChars = node.text.replace(/[\s.\u2026_\-–—:+*•·]/g, '');
  const ruleCharCount = node.text.replace(/[^.\u2026_\-–—]/g, '').length;
  if (nonRuleChars.length === 0 && ruleCharCount >= 3) {
    return true;
  }
  return /(?:\.{5,}|\u2026{2,}|_{5,})/.test(node.text) && nonRuleChars.length <= 24;
}

function cleanTrailingSignatureAndReflection(bodyContent: string): { cleanBody: string; sectPrXml: string } {
  const nodes = splitTopLevelBodyNodes(bodyContent);
  let sectPrXml = '';

  if (nodes.length > 0 && nodes[nodes.length - 1].tag === 'w:sectPr') {
    sectPrXml = nodes.pop()!.xml;
  }

  let endIdx = nodes.length;
  while (endIdx > 0 && isIgnorableEmptyOrMeta(nodes[endIdx - 1])) {
    endIdx--;
  }

  let earliestAnchorIdx = -1;
  let proseGap = 0;
  const scanLimit = Math.max(0, endIdx - 35);

  for (let i = endIdx - 1; i >= scanLimit; i--) {
    const node = nodes[i];

    if (isLessonContentNode(node)) {
      break;
    }

    if (isSignatureAnchor(node) || isReflectionOrCommentAnchor(node)) {
      earliestAnchorIdx = i;
      proseGap = 0;
      continue;
    }

    if (isIgnorableEmptyOrMeta(node) || isBlankRuleOrDotsLine(node) || isDateLocationLine(node)) {
      continue;
    }

    if (node.tag === 'w:tbl') {
      const cellCount = (node.xml.match(/<w:tc\b/g) || []).length;
      if (cellCount <= 2 && node.norm.length <= 220) {
        proseGap++;
        if (proseGap > 5) break;
        continue;
      }
      break;
    }

    if (node.norm.length > 160) {
      break;
    }

    proseGap++;
    if (proseGap > 5) {
      break;
    }
  }

  let cutIdx = endIdx;
  if (earliestAnchorIdx !== -1) {
    cutIdx = earliestAnchorIdx;
    while (
      cutIdx > 0 &&
      (isIgnorableEmptyOrMeta(nodes[cutIdx - 1]) ||
        isBlankRuleOrDotsLine(nodes[cutIdx - 1]) ||
        isDateLocationLine(nodes[cutIdx - 1]))
    ) {
      cutIdx--;
    }
  } else {
    while (cutIdx > 0 && (isIgnorableEmptyOrMeta(nodes[cutIdx - 1]) || isBlankRuleOrDotsLine(nodes[cutIdx - 1]))) {
      cutIdx--;
    }
  }

  const cleanBody = nodes
    .slice(0, cutIdx)
    .map(n => n.xml)
    .join('');

  return { cleanBody, sectPrXml };
}

function cleanLeadingHeader(bodyContent: string): string {
  const nodes = splitTopLevelBodyNodes(bodyContent);
  let cutIdx = 0;
  const limit = Math.min(nodes.length, 12);

  while (cutIdx < limit) {
    const node = nodes[cutIdx];
    if (node.tag === 'w:sectPr') break;

    if (isIgnorableEmptyOrMeta(node)) {
      cutIdx++;
      continue;
    }

    if (node.tag === 'w:tbl') {
      const isScheduleTbl =
        node.norm.length <= 900 &&
        (/\bngay\s*day\b/.test(node.norm) ||
          /\btiet\s*(?:ppct|khgd|tkb)\b/.test(node.norm) ||
          (/\btuan\b/.test(node.norm) && /\blop\b/.test(node.norm)) ||
          (/\btuan\s*:/.test(node.norm) && /\bngay\s*soan\s*:/.test(node.norm)));
      if (isScheduleTbl) {
        cutIdx++;
        continue;
      }
      break;
    }

    if (node.tag === 'w:p' && node.norm.length <= 220) {
      const isHeaderPara =
        /\btuan\s*:/.test(node.norm) ||
        /\btiet\s*(?:ppct|khgd)?\s*:/.test(node.norm) ||
        /\bngay\s*soan\s*:/.test(node.norm) ||
        /\bngay\s*day\s*:/.test(node.norm) ||
        /^lop\s*:/.test(node.norm);
      if (isHeaderPara) {
        cutIdx++;
        continue;
      }
    }

    break;
  }

  return nodes
    .slice(cutIdx)
    .map(n => n.xml)
    .join('');
}

function getXmlAttr(tag: string, attrName: string): string | null {
  const re = new RegExp(`(?:^|\\s)${attrName}="([^"]*)"`);
  const m = tag.match(re);
  return m ? m[1] : null;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractBodyRange(docXml: string): {
  bodyOpenEnd: number;
  bodyEndIndex: number;
  bodyContent: string;
} {
  const bodyOpenMatch = docXml.match(/<w:body(?:\s[^>]*)?>/);
  if (!bodyOpenMatch || bodyOpenMatch.index === undefined) {
    throw new Error('Định dạng file Word không hợp lệ.');
  }
  const bodyOpenEnd = bodyOpenMatch.index + bodyOpenMatch[0].length;
  const bodyEndIndex = docXml.lastIndexOf('</w:body>');
  if (bodyEndIndex === -1 || bodyEndIndex < bodyOpenEnd) {
    throw new Error('Định dạng file Word không hợp lệ.');
  }
  return {
    bodyOpenEnd,
    bodyEndIndex,
    bodyContent: docXml.slice(bodyOpenEnd, bodyEndIndex),
  };
}

const DRAWING_NAMESPACES = [
  { prefix: 'xmlns:r', uri: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships' },
  { prefix: 'xmlns:wp', uri: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing' },
  { prefix: 'xmlns:a', uri: 'http://schemas.openxmlformats.org/drawingml/2006/main' },
  { prefix: 'xmlns:pic', uri: 'http://schemas.openxmlformats.org/drawingml/2006/picture' },
];

function ensureDocumentNamespaces(docXml: string, namespaces = DRAWING_NAMESPACES): string {
  return docXml.replace(/<w:document\b[^>]*>/, (openTag) => {
    let updated = openTag;
    for (const ns of namespaces) {
      if (!new RegExp(`\\b${escapeRegExp(ns.prefix)}=`).test(updated)) {
        updated = updated.replace(/>$/, ` ${ns.prefix}="${ns.uri}">`);
      }
    }
    return updated;
  });
}

interface PreparedDocxPart {
  zip: JSZip;
  documentXml: string;
  headerXml: string;
  cleanBody: string;
  sectPrXml: string;
  baseStyle: { font?: string; size?: string };
  earliestTeachingDate: Date | null;
}

async function prepareProcessedDocxPart(
  file: File,
  options: ProcessingOptions,
  onLog?: (msg: string) => void
): Promise<PreparedDocxPart> {
  const arrayBuffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(arrayBuffer);

  const documentXmlPath = 'word/document.xml';
  const documentXml = await zip.file(documentXmlPath)?.async('string');

  if (!documentXml) {
    throw new Error('Không tìm thấy nội dung tài liệu Word.');
  }

  // Apply string-based merge BEFORE DOM parsing & persist back to zip
  const rawXmlToProcess = options.mergePeriods ? mergePeriodsByString(documentXml) : documentXml;
  if (options.mergePeriods) {
    zip.file(documentXmlPath, rawXmlToProcess);
  }

  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(rawXmlToProcess, 'application/xml');
  const baseStyle = extractBaseStyles(xmlDoc);

  if (options.nlsOptions) {
    onLog?.('>> Đang trích xuất nội dung văn bản...');
    const textContext = await extractTextFromDocx(file);

    onLog?.('>> Đang kết nối AI để thiết kế Năng lực số...');
    const prompt = createIntegrationTextPrompt(
      textContext,
      options.nlsOptions.subject,
      options.nlsOptions.grade,
      options.nlsOptions.appendixText
    );
    const nlsContent = await generateCompetencyIntegration(
      prompt,
      options.nlsOptions.apiKey,
      options.nlsOptions.aiModel
    );

    onLog?.('>> Đang tích hợp Năng lực số vào file Word...');
    const colMode: NlsColumnMode =
      options.nlsOptions?.nlsColumnMode || (options.nlsOptions?.addNlsColumn ? 'col3' : 'col1');
    await injectNLSIntoDocx(zip, nlsContent, (msg) => onLog?.(msg), colMode);
  }

  const { xml: headerXml, earliestTeachingDate } = generateHeaderXml(options, baseStyle);

  // Re-read documentXml because NLS might have modified it
  const currentDocXml = (await zip.file(documentXmlPath)?.async('string')) || rawXmlToProcess;
  const { bodyContent } = extractBodyRange(currentDocXml);

  const cleanBodyContent = cleanLeadingHeader(bodyContent);
  const { cleanBody, sectPrXml } = cleanTrailingSignatureAndReflection(cleanBodyContent);

  return {
    zip,
    documentXml: currentDocXml,
    headerXml,
    cleanBody,
    sectPrXml,
    baseStyle,
    earliestTeachingDate,
  };
}

const SKIP_MERGE_REL_TYPES = new Set([
  'styles',
  'styleswitheffects',
  'settings',
  'websettings',
  'fonttable',
  'theme',
  'numbering',
  'header',
  'footer',
  'footnotes',
  'endnotes',
  'comments',
  'customxml',
  'glossarydocument',
  'people',
  'numberingdefinitions',
  'attachedtemplate',
]);

interface BaseMergeState {
  baseZip: JSZip;
  baseDocOpenTag: string;
  contentTypesXml: string;
  relsXml: string;
  numberingXml: string | null;
  maxAbstractNumId: number;
  maxNumId: number;
  stylesXml: string | null;
  existingStyleIds: Set<string>;
  oleObjectCounter: number;
}

async function initBaseMergeState(baseZip: JSZip, baseDocXml: string): Promise<BaseMergeState> {
  const docOpenMatch = baseDocXml.match(/<w:document\b[^>]*>/);
  if (!docOpenMatch) {
    throw new Error('Không tìm thấy thẻ gốc <w:document> trong file Word đầu tiên.');
  }

  const contentTypesXml =
    (await baseZip.file('[Content_Types].xml')?.async('string')) ||
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>';

  const relsXml =
    (await baseZip.file('word/_rels/document.xml.rels')?.async('string')) ||
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';

  const numberingXml = (await baseZip.file('word/numbering.xml')?.async('string')) || null;
  let maxAbstractNumId = 0;
  let maxNumId = 0;
  if (numberingXml) {
    let m: RegExpExecArray | null;
    const absRe = /<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"/g;
    while ((m = absRe.exec(numberingXml)) !== null) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n) && n > maxAbstractNumId) maxAbstractNumId = n;
    }
    const numRe = /<w:num\b[^>]*w:numId="(\d+)"/g;
    while ((m = numRe.exec(numberingXml)) !== null) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n) && n > maxNumId) maxNumId = n;
    }
  }

  const stylesXml = (await baseZip.file('word/styles.xml')?.async('string')) || null;
  const existingStyleIds = new Set<string>();
  if (stylesXml) {
    let m: RegExpExecArray | null;
    const styleRe = /<w:style\b[^>]*w:styleId="([^"]+)"/g;
    while ((m = styleRe.exec(stylesXml)) !== null) {
      existingStyleIds.add(m[1]);
    }
  }

  return {
    baseZip,
    baseDocOpenTag: docOpenMatch[0],
    contentTypesXml,
    relsXml,
    numberingXml,
    maxAbstractNumId,
    maxNumId,
    stylesXml,
    existingStyleIds,
    oleObjectCounter: 1,
  };
}

function mergeRootOpenTagNamespaces(
  baseOpenTag: string,
  secXml: string,
  tagName = 'w:document'
): string {
  const secOpenMatch = secXml.match(new RegExp(`<${escapeRegExp(tagName)}\\b[^>]*>`));
  if (!secOpenMatch) return baseOpenTag;
  const secOpenTag = secOpenMatch[0];
  let updated = baseOpenTag;

  const xmlnsRe = /\b(xmlns(?::[a-zA-Z0-9_-]+)?)="([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = xmlnsRe.exec(secOpenTag)) !== null) {
    const attrName = m[1];
    const attrVal = m[2];
    if (!new RegExp(`\\b${escapeRegExp(attrName)}=`).test(updated)) {
      updated = updated.replace(/>$/, ` ${attrName}="${attrVal}">`);
    }
  }

  const secIgnorable = getXmlAttr(secOpenTag, 'mc:Ignorable');
  if (secIgnorable && updated.includes('xmlns:mc=')) {
    const tokens = secIgnorable
      .split(/\s+/)
      .filter(Boolean)
      .filter(p => new RegExp(`\\bxmlns:${escapeRegExp(p)}=`).test(updated));

    if (tokens.length > 0) {
      const baseIgnorable = getXmlAttr(updated, 'mc:Ignorable');
      if (baseIgnorable !== null) {
        const merged = Array.from(new Set([...baseIgnorable.split(/\s+/).filter(Boolean), ...tokens])).join(' ');
        updated = updated.replace(/\bmc:Ignorable="[^"]*"/, `mc:Ignorable="${merged}"`);
      } else {
        updated = updated.replace(/>$/, ` mc:Ignorable="${tokens.join(' ')}">`);
      }
    }
  }

  return updated;
}

function appendBeforeClosingRoot(xml: string, closingTag: string, snippet: string): string {
  if (!snippet) return xml;
  if (xml.includes(closingTag)) {
    return xml.replace(closingTag, `${snippet}${closingTag}`);
  }
  return xml;
}

function normalizeXmlRootForAppend(xml: string, rootTagName: string): string {
  const selfClosing = new RegExp(`(<${escapeRegExp(rootTagName)}\\b[^>]*)/>`);
  if (!xml.includes(`</${rootTagName}>`) && selfClosing.test(xml)) {
    return xml.replace(selfClosing, `$1></${rootTagName}>`);
  }
  return xml;
}

async function mergeSecondaryPartIntoBaseZip(
  state: BaseMergeState,
  secZip: JSZip,
  secDocXml: string,
  rawSecBody: string,
  fileIdx: number
): Promise<string> {
  let secBody = rawSecBody;

  // 1. Merge namespaces and mc:Ignorable onto base <w:document>
  state.baseDocOpenTag = mergeRootOpenTagNamespaces(state.baseDocOpenTag, secDocXml, 'w:document');

  // 2. Merge missing <Default> extensions from secondary [Content_Types].xml
  const secCtXml = await secZip.file('[Content_Types].xml')?.async('string');
  const secOverrideByPart = new Map<string, string>();
  if (secCtXml) {
    const defRe = /<Default\b[^>]*\/?>/gi;
    let dm: RegExpExecArray | null;
    while ((dm = defRe.exec(secCtXml)) !== null) {
      const ext = getXmlAttr(dm[0], 'Extension');
      const ct = getXmlAttr(dm[0], 'ContentType');
      if (ext && ct && !new RegExp(`Extension=["']${escapeRegExp(ext)}["']`, 'i').test(state.contentTypesXml)) {
        state.contentTypesXml = appendBeforeClosingRoot(
          state.contentTypesXml,
          '</Types>',
          `<Default Extension="${ext}" ContentType="${ct}"/>`
        );
      }
    }

    const ovRe = /<Override\b[^>]*\/?>/gi;
    let om: RegExpExecArray | null;
    while ((om = ovRe.exec(secCtXml)) !== null) {
      const partName = getXmlAttr(om[0], 'PartName');
      const ct = getXmlAttr(om[0], 'ContentType');
      if (partName && ct) {
        secOverrideByPart.set(partName, ct);
      }
    }
  }

  // 3. Remap and copy body-referenced relationships (images, OLE objects, hyperlinks, etc.)
  const secRelsXml = await secZip.file('word/_rels/document.xml.rels')?.async('string');
  const rIdMap = new Map<string, string>();
  if (secRelsXml) {
    state.relsXml = normalizeXmlRootForAppend(state.relsXml, 'Relationships');
    const relTagRe = /<Relationship\b[^>]*?(?:\/>|><\/Relationship>)/gi;
    let rm: RegExpExecArray | null;
    let relCounter = 1;

    while ((rm = relTagRe.exec(secRelsXml)) !== null) {
      const tag = rm[0];
      const oldId = getXmlAttr(tag, 'Id');
      const relType = getXmlAttr(tag, 'Type');
      const target = getXmlAttr(tag, 'Target');
      const targetMode = getXmlAttr(tag, 'TargetMode');

      if (!oldId || !relType || !target) continue;

      const shortType = (relType.split('/').pop() || '').toLowerCase();
      if (SKIP_MERGE_REL_TYPES.has(shortType)) continue;

      const newRId = `rIdM${fileIdx}_${relCounter++}`;
      rIdMap.set(oldId, newRId);

      if (targetMode && targetMode.toLowerCase() === 'external') {
        state.relsXml = appendBeforeClosingRoot(
          state.relsXml,
          '</Relationships>',
          `<Relationship Id="${newRId}" Type="${relType}" Target="${target}" TargetMode="External"/>`
        );
        continue;
      }

      const normalizedTarget = target.replace(/\\/g, '/');
      const cleanTarget = normalizedTarget.startsWith('/')
        ? normalizedTarget.slice(1)
        : normalizedTarget.startsWith('../')
          ? normalizedTarget.slice(3)
          : `word/${normalizedTarget.replace(/^\.\//, '')}`;
      const zipEntry = secZip.file(cleanTarget);
      if (!zipEntry) continue;

      const bytes = await zipEntry.async('uint8array');
      const relFromWord = cleanTarget.startsWith('word/') ? cleanTarget.slice(5) : cleanTarget;
      const slashIdx = relFromWord.lastIndexOf('/');
      const rawDir = slashIdx !== -1 ? relFromWord.slice(0, slashIdx) : '';
      const baseName = slashIdx !== -1 ? relFromWord.slice(slashIdx + 1) : relFromWord;
      const safeDir = !rawDir || rawDir.includes('..')
        ? (shortType.includes('oleobject') ? 'embeddings' : 'media')
        : rawDir;

      const newRelTarget = `${safeDir}/m${fileIdx}_${baseName}`;
      const newZipPath = `word/${newRelTarget}`;
      state.baseZip.file(newZipPath, bytes);

      const overrideCt = secOverrideByPart.get('/' + cleanTarget);
      if (overrideCt && !state.contentTypesXml.includes(`PartName="/${newZipPath}"`)) {
        state.contentTypesXml = appendBeforeClosingRoot(
          state.contentTypesXml,
          '</Types>',
          `<Override PartName="/${newZipPath}" ContentType="${overrideCt}"/>`
        );
      }

      state.relsXml = appendBeforeClosingRoot(
        state.relsXml,
        '</Relationships>',
        `<Relationship Id="${newRId}" Type="${relType}" Target="${newRelTarget}"/>`
      );
    }
  }

  if (rIdMap.size > 0) {
    secBody = secBody.replace(
      /\b(r:(?:id|embed|link|blip)|o:relid)="([^"]+)"/g,
      (full, attr, oldId) => {
        const mapped = rIdMap.get(oldId);
        return mapped ? `${attr}="${mapped}"` : full;
      }
    );
  }

  // 4. Remap VML shapetype/shape/OLEObject/DrawingML/bookmark IDs so multi-doc merges never collide
  const shapetypeIds = new Set<string>();
  const shapetypeRe = /<v:shapetype\b[^>]*>/g;
  let stm: RegExpExecArray | null;
  while ((stm = shapetypeRe.exec(secBody)) !== null) {
    const idVal = getXmlAttr(stm[0], 'id');
    if (idVal) shapetypeIds.add(idVal);
  }
  if (shapetypeIds.size > 0) {
    secBody = secBody.replace(/<v:shapetype\b[^>]*>/g, (tag) => {
      const idVal = getXmlAttr(tag, 'id');
      return idVal && shapetypeIds.has(idVal)
        ? tag.replace(/\bid="([^"]*)"/, `id="${idVal}_m${fileIdx}"`)
        : tag;
    });
    secBody = secBody.replace(/<v:shape\b[^>]*>/g, (tag) => {
      const typeVal = getXmlAttr(tag, 'type');
      if (typeVal && typeVal.startsWith('#')) {
        const rawTypeId = typeVal.slice(1);
        if (shapetypeIds.has(rawTypeId)) {
          return tag.replace(/\btype="#([^"]*)"/, `type="#${rawTypeId}_m${fileIdx}"`);
        }
      }
      return tag;
    });
  }

  // Keep exact 1:1 pairing between <v:shape id="..."> and <o:OLEObject ShapeID="...">
  secBody = secBody.replace(/<v:shape\b[^>]*>/g, (tag) =>
    tag.replace(/\bid="([^"]+)"/, `id="$1_m${fileIdx}"`)
  );
  secBody = secBody.replace(/<o:OLEObject\b[^>]*>/g, (tag) => {
    let next = tag.replace(/\bShapeID="([^"]+)"/, `ShapeID="$1_m${fileIdx}"`);
    const nextObjId = `_${1800000000 + fileIdx * 100000 + state.oleObjectCounter++}`;
    next = next.replace(/\bObjectID="[^"]*"/, `ObjectID="${nextObjId}"`);
    return next;
  });

  const idOffset = fileIdx * 100000;
  secBody = secBody.replace(/<(wp:docPr|pic:cNvPr|wps:cNvPr|wpg:cNvPr)\b[^>]*>/g, (tag) =>
    tag.replace(/\bid="(\d+)"/, (_m, num) => `id="${parseInt(num, 10) + idOffset}"`)
  );
  secBody = secBody.replace(/<w:bookmarkStart\b[^>]*>/g, (tag) => {
    let next = tag.replace(/\bw:id="(\d+)"/, (_m, num) => `w:id="${parseInt(num, 10) + idOffset}"`);
    next = next.replace(/\bw:name="([^"]+)"/, (_m, name) =>
      name === '_GoBack' ? `w:name="${name}"` : `w:name="${name}_m${fileIdx}"`
    );
    return next;
  });
  secBody = secBody.replace(/<w:bookmarkEnd\b[^>]*>/g, (tag) =>
    tag.replace(/\bw:id="(\d+)"/, (_m, num) => `w:id="${parseInt(num, 10) + idOffset}"`)
  );

  // 5. Merge word/numbering.xml (preserving <w:abstractNum> strictly before <w:num> & root namespaces)
  const secNumberingXml = await secZip.file('word/numbering.xml')?.async('string');
  if (secNumberingXml) {
    if (state.numberingXml === null) {
      const secNumOpen = secNumberingXml.match(/<w:numbering\b[^>]*>/);
      const safeNumOpen = secNumOpen
        ? secNumOpen[0].replace(/\s*\/>$/, '>')
        : '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">';
      state.numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${safeNumOpen}</w:numbering>`;
      if (!state.contentTypesXml.includes('PartName="/word/numbering.xml"')) {
        state.contentTypesXml = appendBeforeClosingRoot(
          state.contentTypesXml,
          '</Types>',
          '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'
        );
      }
      if (!/Target="\/?(?:word\/)?numbering\.xml"/i.test(state.relsXml)) {
        state.relsXml = normalizeXmlRootForAppend(state.relsXml, 'Relationships');
        state.relsXml = appendBeforeClosingRoot(
          state.relsXml,
          '</Relationships>',
          '<Relationship Id="rIdNumMerge" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>'
        );
      }
    } else {
      state.numberingXml = normalizeXmlRootForAppend(state.numberingXml, 'w:numbering');
      state.numberingXml = state.numberingXml.replace(/<w:numbering\b[^>]*>/, (baseTag) =>
        mergeRootOpenTagNamespaces(baseTag, secNumberingXml, 'w:numbering')
      );
    }

    const abstractNumMap = new Map<string, string>();
    const remappedAbstractBlocks: string[] = [];
    const absBlockRe = /<w:abstractNum\b[^>]*>[\s\S]*?<\/w:abstractNum>/g;
    let abm: RegExpExecArray | null;
    while ((abm = absBlockRe.exec(secNumberingXml)) !== null) {
      let block = abm[0];
      const openMatch = block.match(/^<w:abstractNum\b[^>]*>/);
      const oldAbsId = openMatch ? getXmlAttr(openMatch[0], 'w:abstractNumId') : null;
      if (!oldAbsId) continue;

      const newAbsId = String(++state.maxAbstractNumId);
      abstractNumMap.set(oldAbsId, newAbsId);

      block = block
        .replace(/^(<w:abstractNum\b[^>]*?)\bw:abstractNumId="[^"]*"/, `$1w:abstractNumId="${newAbsId}"`)
        .replace(/<w:lvlPicBulletId\b[^>]*\/>/g, '');
      remappedAbstractBlocks.push(block);
    }

    const numIdMap = new Map<string, string>();
    const remappedNumBlocks: string[] = [];
    const numBlockRe = /<w:num\b[^>]*>[\s\S]*?<\/w:num>/g;
    let nm: RegExpExecArray | null;
    while ((nm = numBlockRe.exec(secNumberingXml)) !== null) {
      let block = nm[0];
      const openMatch = block.match(/^<w:num\b[^>]*>/);
      const oldNumId = openMatch ? getXmlAttr(openMatch[0], 'w:numId') : null;
      if (!oldNumId || oldNumId === '0') continue;

      const newNumId = String(++state.maxNumId);
      numIdMap.set(oldNumId, newNumId);

      block = block
        .replace(/^(<w:num\b[^>]*?)\bw:numId="[^"]*"/, `$1w:numId="${newNumId}"`)
        .replace(/<w:abstractNumId\b([^>]*?)w:val="([^"]*)"/g, (full, before, refAbsId) => {
          const mappedAbs = abstractNumMap.get(refAbsId);
          return mappedAbs ? `<w:abstractNumId${before}w:val="${mappedAbs}"` : full;
        });
      remappedNumBlocks.push(block);
    }

    if (remappedAbstractBlocks.length > 0) {
      const absInsert = remappedAbstractBlocks.join('');
      const firstNumMatch = state.numberingXml.match(/<w:num\b/);
      if (firstNumMatch && firstNumMatch.index !== undefined) {
        state.numberingXml =
          state.numberingXml.slice(0, firstNumMatch.index) +
          absInsert +
          state.numberingXml.slice(firstNumMatch.index);
      } else {
        state.numberingXml = appendBeforeClosingRoot(state.numberingXml, '</w:numbering>', absInsert);
      }
    }

    if (remappedNumBlocks.length > 0) {
      state.numberingXml = appendBeforeClosingRoot(state.numberingXml, '</w:numbering>', remappedNumBlocks.join(''));
    }

    if (numIdMap.size > 0) {
      secBody = secBody.replace(/<w:numId\b([^>]*?)w:val="([^"]*)"/g, (full, before, oldNumId) => {
        if (oldNumId === '0') return full;
        const mappedNum = numIdMap.get(oldNumId);
        return mappedNum ? `<w:numId${before}w:val="${mappedNum}"` : full;
      });
    }
  }

  // 6. Merge non-colliding style definitions from secondary word/styles.xml
  const secStylesXml = await secZip.file('word/styles.xml')?.async('string');
  if (state.stylesXml && secStylesXml) {
    state.stylesXml = normalizeXmlRootForAppend(state.stylesXml, 'w:styles');
    state.stylesXml = state.stylesXml.replace(/<w:styles\b[^>]*>/, (baseTag) =>
      mergeRootOpenTagNamespaces(baseTag, secStylesXml, 'w:styles')
    );
    const styleBlockRe = /<w:style\b[^>]*>[\s\S]*?<\/w:style>/g;
    const newStyleBlocks: string[] = [];
    let sm: RegExpExecArray | null;
    while ((sm = styleBlockRe.exec(secStylesXml)) !== null) {
      const block = sm[0];
      const openMatch = block.match(/^<w:style\b[^>]*>/);
      const styleId = openMatch ? getXmlAttr(openMatch[0], 'w:styleId') : null;
      if (!styleId || state.existingStyleIds.has(styleId)) continue;

      state.existingStyleIds.add(styleId);
      // Do not allow secondary styles to override base document default style
      const safeBlock = block.replace(/^(<w:style\b[^>]*?)\s+w:default="(?:1|true)"/i, '$1');
      newStyleBlocks.push(safeBlock);
    }

    if (newStyleBlocks.length > 0) {
      state.stylesXml = appendBeforeClosingRoot(state.stylesXml, '</w:styles>', newStyleBlocks.join(''));
    }
  }

  // 7. Strip mid-document sectPr & unmerged footnote/endnote/comment references from secondary body
  secBody = secBody
    .replace(/<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/g, '')
    .replace(/<w:footnoteReference\b[^>]*\/>/g, '')
    .replace(/<w:endnoteReference\b[^>]*\/>/g, '')
    .replace(/<w:commentRangeStart\b[^>]*\/>/g, '')
    .replace(/<w:commentRangeEnd\b[^>]*\/>/g, '')
    .replace(/<w:commentReference\b[^>]*\/>/g, '');

  return secBody;
}

function flushMergeStateToZip(state: BaseMergeState): void {
  state.baseZip.file('[Content_Types].xml', state.contentTypesXml);
  state.baseZip.file('word/_rels/document.xml.rels', state.relsXml);
  if (state.numberingXml !== null) {
    state.baseZip.file('word/numbering.xml', state.numberingXml);
  }
  if (state.stylesXml !== null) {
    state.baseZip.file('word/styles.xml', state.stylesXml);
  }
}

export async function processWordFile(file: File, options: ProcessingOptions, onLog?: (msg: string) => void): Promise<Blob> {
  const prepared = await prepareProcessedDocxPart(file, options, onLog);
  const { zip, documentXml, headerXml, cleanBody, sectPrXml, baseStyle, earliestTeachingDate } = prepared;

  // Embed signature image once if provided
  if (options.reflection?.signatureImage) {
    await embedSignatureToZip(zip, options.reflection.signatureImage);
  }

  const reflectionXml = options.reflection
    ? generateReflectionXml(options.reflection, baseStyle, earliestTeachingDate, options.prepDate, options.weekOffset)
    : '';

  const { bodyOpenEnd, bodyEndIndex } = extractBodyRange(documentXml);
  let newDocumentXml =
    documentXml.slice(0, bodyOpenEnd) +
    headerXml +
    cleanBody +
    reflectionXml +
    sectPrXml +
    documentXml.slice(bodyEndIndex);

  if (options.reflection?.signatureImage) {
    newDocumentXml = ensureDocumentNamespaces(newDocumentXml);
  }

  zip.file('word/document.xml', newDocumentXml);

  if (
    options.headerFooter &&
    (options.headerFooter.topLeft ||
      options.headerFooter.topRight ||
      options.headerFooter.bottomLeft ||
      options.headerFooter.bottomRight)
  ) {
    await applyHeaderFooterToZip(zip, options.headerFooter);
  }

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

export interface MergeLessonPlanInput {
  file: File;
  options: ProcessingOptions;
}

const MERGE_PAGE_BREAK_XML = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

/**
 * Processes all lesson plans (keeping each plan's chained week/period schedule & NLS integration),
 * merges them into a single .docx separated by page breaks, strips intermediate signatures,
 * and appends ONE reflection & signature block at the very end using File 1's signing date.
 */
export async function processAndMergeWordFiles(
  items: MergeLessonPlanInput[],
  onLog?: (msg: string) => void
): Promise<Blob> {
  if (items.length === 0) {
    throw new Error('Không có file giáo án nào để xử lý.');
  }
  if (items.length === 1) {
    return processWordFile(items[0].file, items[0].options, onLog);
  }

  const parts: PreparedDocxPart[] = [];
  for (let i = 0; i < items.length; i++) {
    const part = await prepareProcessedDocxPart(items[i].file, items[i].options, (msg) =>
      onLog?.(`[File ${i + 1}] ${msg}`)
    );
    parts.push(part);
  }

  const state = await initBaseMergeState(parts[0].zip, parts[0].documentXml);
  let combinedBody = parts[0].headerXml + parts[0].cleanBody;

  for (let i = 1; i < parts.length; i++) {
    onLog?.(`>> Đang gộp giáo án ${i + 1}/${parts.length} vào tài liệu chung...`);
    const mergedSecBody = await mergeSecondaryPartIntoBaseZip(
      state,
      parts[i].zip,
      parts[i].documentXml,
      parts[i].cleanBody,
      i
    );
    combinedBody += MERGE_PAGE_BREAK_XML + parts[i].headerXml + mergedSecBody;
  }

  // Flush merged Content_Types, rels, numbering, styles BEFORE signature/header-footer additions
  flushMergeStateToZip(state);

  const file0Options = items[0].options;
  if (file0Options.reflection?.signatureImage) {
    await embedSignatureToZip(state.baseZip, file0Options.reflection.signatureImage);
  }

  const singleEndReflectionXml = file0Options.reflection
    ? generateReflectionXml(
        file0Options.reflection,
        parts[0].baseStyle,
        parts[0].earliestTeachingDate,
        file0Options.prepDate,
        file0Options.weekOffset
      )
    : '';

  const { bodyOpenEnd, bodyEndIndex } = extractBodyRange(parts[0].documentXml);
  let beforeBody = parts[0].documentXml.slice(0, bodyOpenEnd);
  beforeBody = beforeBody.replace(/<w:document\b[^>]*>/, state.baseDocOpenTag);

  let newDocumentXml =
    beforeBody +
    combinedBody +
    singleEndReflectionXml +
    parts[0].sectPrXml +
    parts[0].documentXml.slice(bodyEndIndex);

  if (file0Options.reflection?.signatureImage) {
    newDocumentXml = ensureDocumentNamespaces(newDocumentXml);
  }

  state.baseZip.file('word/document.xml', newDocumentXml);

  if (
    file0Options.headerFooter &&
    (file0Options.headerFooter.topLeft ||
      file0Options.headerFooter.topRight ||
      file0Options.headerFooter.bottomLeft ||
      file0Options.headerFooter.bottomRight)
  ) {
    await applyHeaderFooterToZip(state.baseZip, file0Options.headerFooter);
  }

  return state.baseZip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

export function calculateSignatureDimensions(signatureImage?: string, maxW = 1500000, maxH = 750000): { cx: number; cy: number } {
  let cx = maxW;
  let cy = maxH;
  if (!signatureImage) return { cx, cy };
  try {
    const clean = signatureImage.replace(/^data:image\/\w+;base64,/, '');
    const binary = atob(clean.slice(0, 50));
    if (binary.length >= 24) {
      const width = ((binary.charCodeAt(16) << 24) |
                    (binary.charCodeAt(17) << 16) |
                    (binary.charCodeAt(18) << 8) |
                    binary.charCodeAt(19)) >>> 0;
      const height = ((binary.charCodeAt(20) << 24) |
                     (binary.charCodeAt(21) << 16) |
                     (binary.charCodeAt(22) << 8) |
                     binary.charCodeAt(23)) >>> 0;
      if (width > 0 && height > 0) {
        const ratio = width / height;
        if (ratio >= maxW / maxH) {
          cx = maxW;
          cy = Math.round(maxW / ratio);
        } else {
          cy = maxH;
          cx = Math.round(maxH * ratio);
        }
      }
    }
  } catch (e) {}
  return { cx, cy };
}

export async function embedSignatureToZip(zip: JSZip, signatureImage: string): Promise<void> {
  const base64 = signatureImage.replace(/^data:image\/\w+;base64,/, '');
  zip.file('word/media/signature.png', base64, { base64: true });

  const contentTypesPath = '[Content_Types].xml';
  let contentTypesXml = await zip.file(contentTypesPath)?.async('string');
  if (contentTypesXml && !/Extension="png"/i.test(contentTypesXml)) {
    const pngType = '<Default Extension="png" ContentType="image/png"/>';
    contentTypesXml = contentTypesXml.replace('</Types>', pngType + '</Types>');
    zip.file(contentTypesPath, contentTypesXml);
  }

  const relsPath = 'word/_rels/document.xml.rels';
  let relsXml = await zip.file(relsPath)?.async('string');
  if (relsXml) {
    if (!relsXml.includes('Id="rIdSig"')) {
      const relNode = '<Relationship Id="rIdSig" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/signature.png"/>';
      relsXml = relsXml.replace('</Relationships>', relNode + '</Relationships>');
      zip.file(relsPath, relsXml);
    }
  } else {
    const newRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdSig" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/signature.png"/>
</Relationships>`;
    zip.file(relsPath, newRels);
  }
}

export interface QuickSignOptions {
  teacherName?: string;
  location?: string;
  approverTitle?: string;
  approverName?: string;
  signingDate?: Date | string;
  autoSigningDate?: boolean;
  signingDateMode?: SigningDateMode;
  customSigningDate?: string;
  prepDate?: Date;
  earliestTeachingDate?: Date | null;
  signatureImage: string;
  showReflection?: boolean;
  reflectionLines?: number;
  showSigningDate?: boolean;
  signatureSpace?: 'compact' | 'spacious' | 'extra';
}

function buildQuickSignReflectionConfig(options: QuickSignOptions): ReflectionSettings {
  return {
    enabled: true,
    title: 'Rút kinh nghiệm',
    contentLines: options.reflectionLines || 3,
    approverTitle: (options.approverTitle as any) || 'TỔ TRƯỞNG KÝ DUYỆT',
    approverName: options.approverName || '',
    year: (options.signingDate instanceof Date ? format(options.signingDate, 'yyyy') : null) || '2026',
    autoSigningDate: options.autoSigningDate !== false,
    signingDateMode:
      options.signingDateMode ||
      (options.autoSigningDate === false ? (options.customSigningDate ? 'custom' : 'blank') : 'auto'),
    customSigningDate: options.customSigningDate,
    showReflection: options.showReflection ?? false,
    showSigningDate: options.showSigningDate !== false,
    location: options.location || 'Đường Hào',
    teacherName: options.teacherName || 'Phạm Đình Quang',
    insertSignature: true,
    signatureImage: options.signatureImage,
    signatureSpace: options.signatureSpace || 'spacious',
  };
}

/**
 * Directly signs a Word document (.docx) at the teacher's signature slot:
 * - Detects existing signature table with 'GIÁO VIÊN THỰC HIỆN' / 'Người soạn' / 'Giáo viên giảng dạy' and inserts signature.
 * - If not found, appends the standardized 2-column signature table before the final sectPr.
 * - Does not modify headers, timetable tables, or document body text.
 */
export async function signWordDocument(
  file: File | Blob,
  options: QuickSignOptions,
  onLog?: (msg: string) => void
): Promise<Blob> {
  onLog?.('>> Đang mở file Word...');
  const arrayBuffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(arrayBuffer);

  onLog?.('>> Đang nhúng ảnh chữ ký...');
  await embedSignatureToZip(zip, options.signatureImage);

  const documentXmlPath = 'word/document.xml';
  let docXml = await zip.file(documentXmlPath)?.async('string');
  if (!docXml) throw new Error('Không đọc được nội dung văn bản (word/document.xml).');

  docXml = ensureDocumentNamespaces(docXml);

  const { bodyOpenEnd, bodyEndIndex, bodyContent } = extractBodyRange(docXml);

  onLog?.('>> Đang dọn dẹp và chuẩn bị vị trí ký...');
  const { cleanBody, sectPrXml } = cleanTrailingSignatureAndReflection(bodyContent);

  const reflectionConfig = buildQuickSignReflectionConfig(options);
  const sigBlockXml = generateReflectionXml(
    reflectionConfig,
    { font: 'Times New Roman', size: '28' },
    options.earliestTeachingDate || (options.signingDate instanceof Date ? options.signingDate : null),
    options.prepDate || new Date()
  );

  const newDocXml =
    docXml.slice(0, bodyOpenEnd) + cleanBody + sigBlockXml + sectPrXml + docXml.slice(bodyEndIndex);

  zip.file(documentXmlPath, newDocXml);

  onLog?.('>> Hoàn tất ký giáo án!');
  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

/**
 * Merges multiple Word documents into a single .docx separated by page breaks,
 * strips trailing signatures/reflections from every part, and appends ONE signature
 * block at the very end using File 1's signing options & date.
 */
export async function signAndMergeWordDocuments(
  files: Array<File | Blob>,
  options: QuickSignOptions,
  onLog?: (msg: string) => void
): Promise<Blob> {
  if (files.length === 0) {
    throw new Error('Không có file giáo án nào để ký.');
  }
  if (files.length === 1) {
    return signWordDocument(files[0], options, onLog);
  }

  onLog?.(`>> Đang mở và chuẩn hóa ${files.length} file để gộp ký...`);
  const parts: Array<{ zip: JSZip; docXml: string; cleanBody: string; sectPrXml: string }> = [];

  for (let i = 0; i < files.length; i++) {
    const arrayBuffer = await files[i].arrayBuffer();
    const zip = await JSZip.loadAsync(arrayBuffer);
    const docXml = await zip.file('word/document.xml')?.async('string');
    if (!docXml) {
      throw new Error(`Không đọc được nội dung văn bản (word/document.xml) ở File ${i + 1}.`);
    }
    const { bodyContent } = extractBodyRange(docXml);
    const { cleanBody, sectPrXml } = cleanTrailingSignatureAndReflection(bodyContent);
    parts.push({ zip, docXml, cleanBody, sectPrXml });
  }

  const state = await initBaseMergeState(parts[0].zip, parts[0].docXml);
  let combinedBody = parts[0].cleanBody;

  for (let i = 1; i < parts.length; i++) {
    onLog?.(`>> Đang gộp File ${i + 1}/${parts.length}...`);
    const mergedSecBody = await mergeSecondaryPartIntoBaseZip(
      state,
      parts[i].zip,
      parts[i].docXml,
      parts[i].cleanBody,
      i
    );
    combinedBody += MERGE_PAGE_BREAK_XML + mergedSecBody;
  }

  flushMergeStateToZip(state);

  onLog?.('>> Đang nhúng ảnh chữ ký duy nhất ở cuối file gộp...');
  await embedSignatureToZip(state.baseZip, options.signatureImage);

  const reflectionConfig = buildQuickSignReflectionConfig(options);
  const sigBlockXml = generateReflectionXml(
    reflectionConfig,
    { font: 'Times New Roman', size: '28' },
    options.earliestTeachingDate || (options.signingDate instanceof Date ? options.signingDate : null),
    options.prepDate || new Date()
  );

  const { bodyOpenEnd, bodyEndIndex } = extractBodyRange(parts[0].docXml);
  let beforeBody = parts[0].docXml.slice(0, bodyOpenEnd);
  beforeBody = beforeBody.replace(/<w:document\b[^>]*>/, state.baseDocOpenTag);

  let newDocXml =
    beforeBody + combinedBody + sigBlockXml + parts[0].sectPrXml + parts[0].docXml.slice(bodyEndIndex);
  newDocXml = ensureDocumentNamespaces(newDocXml);

  state.baseZip.file('word/document.xml', newDocXml);

  onLog?.(`>> Hoàn tất gộp & ký ${files.length} giáo án (1 chữ ký cuối theo File 1)!`);
  return state.baseZip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

