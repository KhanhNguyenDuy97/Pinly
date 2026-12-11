package vn.pinly;

import android.util.Xml;
import org.xmlpull.v1.XmlPullParser;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.util.*;
import java.util.zip.*;

/** Bounded, offline reader for the first worksheet of a standard XLSX workbook. */
public final class ExcelImporter {
    private static final int MAX_FILE = 5 * 1024 * 1024, MAX_EXPANDED = 12 * 1024 * 1024;
    private static final int MAX_ROWS = 5001, MAX_COLUMNS = 16, MAX_TEXT = 1000000;
    private ExcelImporter() {}

    private static byte[] read(InputStream input, int limit) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192]; int count;
        while ((count = input.read(buffer)) != -1) {
            if (out.size() + count > limit) throw new IOException("File quá lớn. Tối đa 5 MB, 5.000 địa điểm và 12 MB sau giải nén.");
            out.write(buffer, 0, count);
        }
        return out.toByteArray();
    }

    private static XmlPullParser xml(byte[] bytes) throws Exception {
        if (bytes == null) throw new IOException("File Excel thiếu thành phần bắt buộc.");
        XmlPullParser parser = Xml.newPullParser();
        parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, true);
        parser.setInput(new ByteArrayInputStream(bytes), null);
        return parser;
    }

    private static int next(XmlPullParser parser) throws Exception {
        int event = parser.nextToken();
        if (event == XmlPullParser.DOCDECL) throw new IOException("Không hỗ trợ XML có DTD.");
        return event;
    }

    public static JSONObject parse(InputStream input) throws Exception {
        byte[] compressed = read(input, MAX_FILE);
        Map<String, byte[]> files = new HashMap<>();
        int expanded = 0, entries = 0;
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(compressed))) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                if (++entries > 256) throw new IOException("Workbook có quá nhiều thành phần.");
                byte[] bytes = read(zip, MAX_EXPANDED - expanded); expanded += bytes.length;
                String path = entry.getName();
                if (path.equals("xl/workbook.xml") || path.equals("xl/_rels/workbook.xml.rels")
                        || path.equals("xl/sharedStrings.xml") || path.startsWith("xl/worksheets/")) {
                    if (files.put(path, bytes) != null) throw new IOException("Workbook chứa thành phần trùng.");
                }
            }
        }
        XmlPullParser workbook = xml(files.get("xl/workbook.xml")); String sheetId = null, sheetName = "Sheet 1";
        while (next(workbook) != XmlPullParser.END_DOCUMENT) {
            if (workbook.getEventType() == XmlPullParser.START_TAG && workbook.getName().equals("sheet")) {
                sheetName = workbook.getAttributeValue(null, "name");
                for (int i = 0; i < workbook.getAttributeCount(); i++)
                    if (workbook.getAttributeName(i).equals("id")) sheetId = workbook.getAttributeValue(i);
                break;
            }
        }
        if (sheetId == null) throw new IOException("Không tìm thấy sheet đầu tiên.");
        XmlPullParser relationships = xml(files.get("xl/_rels/workbook.xml.rels")); String sheetPath = null;
        while (next(relationships) != XmlPullParser.END_DOCUMENT) {
            if (relationships.getEventType() == XmlPullParser.START_TAG && relationships.getName().equals("Relationship")
                    && sheetId.equals(relationships.getAttributeValue(null, "Id"))) {
                if ("External".equals(relationships.getAttributeValue(null, "TargetMode"))) throw new IOException("Không đọc sheet liên kết bên ngoài.");
                String target = relationships.getAttributeValue(null, "Target");
                sheetPath = target == null ? null : target.startsWith("/") ? target.substring(1) : "xl/" + target;
            }
        }
        if (sheetPath == null || !sheetPath.startsWith("xl/worksheets/") || sheetPath.contains(".."))
            throw new IOException("Đường dẫn worksheet không hợp lệ.");
        ArrayList<String> shared = new ArrayList<>(); int textCount = 0;
        if (files.containsKey("xl/sharedStrings.xml")) {
            XmlPullParser strings = xml(files.get("xl/sharedStrings.xml")); StringBuilder value = null;
            while (next(strings) != XmlPullParser.END_DOCUMENT) {
                if (strings.getEventType() == XmlPullParser.START_TAG && strings.getName().equals("si")) value = new StringBuilder();
                else if (strings.getEventType() == XmlPullParser.START_TAG && strings.getName().equals("t") && value != null) {
                    String text = strings.nextText(); textCount += text.length();
                    if (textCount > MAX_TEXT) throw new IOException("Nội dung văn bản quá lớn.");
                    value.append(text);
                } else if (strings.getEventType() == XmlPullParser.END_TAG && strings.getName().equals("si")) {
                    if (shared.size() >= 50000) throw new IOException("Quá nhiều chuỗi trong Excel.");
                    shared.add(value == null ? "" : value.toString()); value = null;
                }
            }
        }
        XmlPullParser sheet = xml(files.get(sheetPath)); JSONArray rows = new JSONArray(), numbers = new JSONArray();
        String[] cells = null; int column = -1, fallbackColumn = 0, rowNumber = 0, formulaCount = 0, outputTextCount = 0;
        String type = null; StringBuilder cell = null; boolean formula = false;
        while (next(sheet) != XmlPullParser.END_DOCUMENT) {
            int event = sheet.getEventType(); String tag = sheet.getName();
            if (event == XmlPullParser.START_TAG && "row".equals(tag)) {
                cells = new String[MAX_COLUMNS]; Arrays.fill(cells, ""); fallbackColumn = 0; rowNumber++;
                String number = sheet.getAttributeValue(null, "r"); if (number != null) rowNumber = Integer.parseInt(number);
            } else if (event == XmlPullParser.START_TAG && "c".equals(tag) && cells != null) {
                String reference = sheet.getAttributeValue(null, "r"); column = fallbackColumn;
                if (reference != null) { column = 0; int letters = 0; for (char c : reference.toCharArray()) { if (c < 'A' || c > 'Z') break; column = column * 26 + c - 'A' + 1; if (++letters > 3) throw new IOException("Cột Excel không hợp lệ."); } column--; }
                fallbackColumn = column + 1; type = sheet.getAttributeValue(null, "t"); cell = new StringBuilder(); formula = false;
            } else if (event == XmlPullParser.START_TAG && "f".equals(tag) && cell != null) {
                formula = true; formulaCount++;
            } else if (event == XmlPullParser.START_TAG && ("v".equals(tag) || "t".equals(tag)) && cell != null) {
                String text = sheet.nextText(); textCount += text.length();
                if (textCount > MAX_TEXT) throw new IOException("Nội dung văn bản quá lớn.");
                cell.append(text);
            } else if (event == XmlPullParser.END_TAG && "c".equals(tag) && cell != null) {
                String value = cell.toString();
                if ("s".equals(type) && !value.isEmpty()) {
                    int index = Integer.parseInt(value); if (index < 0 || index >= shared.size()) throw new IOException("Bảng chuỗi Excel không hợp lệ.");
                    value = shared.get(index);
                }
                if (column >= 0 && column < MAX_COLUMNS) {
                    if (value.length() > 512) throw new IOException("Một ô có quá 512 ký tự. Hãy rút gọn dữ liệu trước khi nhập.");
                    outputTextCount += value.length();
                    if (outputTextCount > MAX_TEXT) throw new IOException("Nội dung worksheet quá lớn. Hãy chia thành các file nhỏ hơn.");
                    cells[column] = formula || "e".equals(type) || "b".equals(type) ? "" : value;
                }
                cell = null;
            } else if (event == XmlPullParser.END_TAG && "row".equals(tag) && cells != null) {
                boolean nonempty = false; for (String value : cells) if (!value.trim().isEmpty()) nonempty = true;
                if (nonempty) {
                    if (rows.length() >= MAX_ROWS) throw new IOException("Tối đa 5.000 địa điểm và một dòng tiêu đề.");
                    JSONArray row = new JSONArray(); for (String value : cells) row.put(value);
                    rows.put(row); numbers.put(rowNumber);
                }
                cells = null;
            }
        }
        if (rows.length() == 0) throw new IOException("Sheet đầu tiên không có dữ liệu.");
        return new JSONObject().put("sheet", sheetName).put("rows", rows).put("rowNumbers", numbers).put("formulas", formulaCount);
    }
}
