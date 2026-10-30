// Router spike: builds GraphHopper custom areas (`custom_areas.directory`) so
// the custom models can say `in_green`, `in_busy`, `in_water` and
// `in_residential`.
//
//   java -cp graphhopper-web-11.1.jar areas.java green green.geojsonseq out.geojson
//   java -cp graphhopper-web-11.1.jar areas.java busy roads.geojsonseq out.geojson
//   java -cp graphhopper-web-11.1.jar areas.java water water.geojsonseq out.geojson
//   java -cp graphhopper-web-11.1.jar areas.java residential residential.geojsonseq out.geojson
//   java -cp graphhopper-web-11.1.jar areas.java livestock livestock.geojsonseq out.geojson
//   java -cp graphhopper-web-11.1.jar areas.java meet meet.geojsonseq out.geojson
//
// Options (after the paths): --simplify-m=<m>, the simplification tolerance,
// and --min-m2=<m2>, the smallest polygon kept. Defaults: 5 m and 1,000 m2 for
// green, water and residential; about 1.5 m and none for busy, as before. The
// UK areas at 1.5 m and no minimum held 9.9 GB of heap in GraphHopper
// (docs/evidence/GH-WEEKLY).
//
// The input is read one feature at a time: a GeoJSON sequence (`osmium export
// -f geojsonseq -x print_record_separator=false`, one feature per line) or a
// FeatureCollection, which gives the same result. Reading a whole UK file as
// one JSON tree ran out of an 8 GB heap (docs/evidence/GH-WEEKLY).
//
// green: `osmium export` polygons of parks, commons, woods, grass, heath ...
//        (areas under 0.2 ha dropped, grass under 0.5 ha dropped), unioned.
// busy:  a 15 m band either side of trunk, primary, secondary and tertiary
//        roads, so pavements mapped as separate footways beside them can be
//        penalised like the road itself.
// water: a 25 m band along rivers, streams and canals and round the edges
//        of lakes and ponds (>= 500 m2), for "by the water" paths.
// residential: landuse=residential, for walks through housing estates.
// livestock: farmland and pasture (landuse=farmland, meadow=pasture), so a
//        loop that crosses them carries a livestock notice (services/graphhopper,
//        T39). Advice only: the models do not use it.
// meet:  dog parks, playgrounds and schools, and a 25 m band round them (a
//        playground or school mapped as a point gets a 25 m circle), for the
//        "fewer likely meeting points" loop option (T39).
//
// Polygons must be unioned: GraphHopper tests areas with a JTS
// PreparedPolygon, whose point-in-polygon test is even-odd, so overlapping
// parts (a wood inside a park) would read as "outside". The union is built a
// 0.02 degree grid cell at a time (tiles), so the output is the cells' pieces:
// they touch along cell edges and never overlap.
//
// Runs on the JTS and Jackson classes bundled in the GraphHopper jar.
import com.bedatadriven.jackson.datatype.jts.JtsModule;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.locationtech.jts.geom.Envelope;
import org.locationtech.jts.geom.Geometry;
import org.locationtech.jts.geom.GeometryFactory;
import org.locationtech.jts.geom.Polygon;
import org.locationtech.jts.geom.PrecisionModel;
import org.locationtech.jts.geom.TopologyException;
import org.locationtech.jts.geom.util.AffineTransformation;
import org.locationtech.jts.geom.util.GeometryFixer;
import org.locationtech.jts.geom.util.PolygonExtracter;
import org.locationtech.jts.index.strtree.STRtree;
import org.locationtech.jts.operation.overlayng.OverlayNG;
import org.locationtech.jts.operation.overlayng.OverlayNGRobust;
import org.locationtech.jts.operation.overlayng.UnaryUnionNG;
import org.locationtech.jts.simplify.TopologyPreservingSimplifier;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

public class GhAreas {
    static final double M_PER_DEG = 111_320;
    static final double MIN_AREA_M2 = 2_000;
    static final double MIN_GRASS_M2 = 5_000;
    static final double BUSY_BAND_M = 15;
    static final Set<String> BUSY = Set.of("trunk", "trunk_link", "primary", "primary_link",
            "secondary", "secondary_link", "tertiary", "tertiary_link");
    /** Paths within this of a waterway or a lake's edge are "by the water". */
    static final double WATER_BAND_M = 25;
    static final double MIN_POND_M2 = 500;
    /** Paths within this of a dog park, playground or school pass a likely meeting point. */
    static final double MEET_BAND_M = 25;
    /** Areas are built a grid cell of this many degrees at a time (tiles). */
    static final double CELL_DEG = 0.02;
    /** Parts are clipped this far outside a cell, so its simplified edges are not cut short. */
    static final double CELL_MARGIN_DEG = 0.001;
    /** 1e-7 degrees (about 1 cm): the grid of the overlay's last fallback. */
    static final PrecisionModel CM = new PrecisionModel(1e7);
    /**
     * Simplification tolerance (m, applied as m / M_PER_DEG degrees). Busy keeps
     * its old 0.000015 degrees (about 1.5 m), so it is unchanged; the others 5 m.
     */
    static final double BUSY_SIMPLIFY_M = 0.000015 * M_PER_DEG;
    static final double SIMPLIFY_M = 5;
    /** Polygons smaller than this (m2) are dropped from green, water and residential. */
    static final double MIN_PIECE_M2 = 1_000;

    /** A band `meters` either side of a geometry, buffered in a local equirectangular frame. */
    static Geometry band(Geometry g, double meters) {
        double k = Math.cos(Math.toRadians(g.getCentroid().getY()));
        Geometry local = AffineTransformation.scaleInstance(k, 1).transform(g);
        return AffineTransformation.scaleInstance(1 / k, 1).transform(local.buffer(meters / M_PER_DEG, 4));
    }

    /**
     * The area, built a grid cell at a time and returned as the cells' pieces
     * (polygons that touch along cell edges and never overlap).
     *
     * For each cell the parts that reach it are clipped to the cell plus a
     * margin, joined (water: one buffer of its lines, at the whole collection's
     * scale as before; the others: a union), simplified, and clipped to the cell
     * itself. Without simplification that is exactly the old area cut along the
     * cell edges; with it, an edge moves at most the tolerance. Polygons under
     * `minM2` are dropped before the cut to the cell, so a big park is never
     * lost where a cell edge leaves a sliver of it in the next cell.
     *
     * One union or buffer of the whole UK held it all at once: the green union
     * ran over 40 minutes in JTS's snapping fallback, water needed far more than the
     * heap (a 2 GB heap for London's 8 MB of water). A cell is small, so memory
     * is the parts plus the finished pieces (docs/evidence/GH-WEEKLY).
     */
    static Geometry tiles(List<Geometry> parts, GeometryFactory factory, boolean water, double simplifyM, double minM2) {
        double simplifyDeg = simplifyM / M_PER_DEG;
        if (parts.isEmpty()) return factory.createMultiPolygon();
        double k = water ? Math.cos(Math.toRadians(factory.buildGeometry(parts).getCentroid().getY())) : 1;
        // How far outside a cell a part can still change it: the band's width
        // (in degrees of longitude, the wider way), plus room for the simplifier.
        double reach = (water ? WATER_BAND_M / M_PER_DEG / k : 0) + CELL_MARGIN_DEG;
        STRtree index = new STRtree();
        Envelope all = new Envelope();
        for (Geometry g : parts) {
            index.insert(g.getEnvelopeInternal(), g);
            all.expandToInclude(g.getEnvelopeInternal());
        }
        all.expandBy(reach);
        List<Polygon> pieces = new ArrayList<>();
        long r0 = (long) Math.floor(all.getMinY() / CELL_DEG), r1 = (long) Math.floor(all.getMaxY() / CELL_DEG);
        long c0 = (long) Math.floor(all.getMinX() / CELL_DEG), c1 = (long) Math.floor(all.getMaxX() / CELL_DEG);
        for (long r = r0; r <= r1; r++) {
            for (long c = c0; c <= c1; c++) {
                Envelope cell = new Envelope(c * CELL_DEG, (c + 1) * CELL_DEG, r * CELL_DEG, (r + 1) * CELL_DEG);
                Envelope wide = new Envelope(cell);
                wide.expandBy(reach);
                @SuppressWarnings("unchecked")
                List<Geometry> hits = index.query(wide);
                if (hits.isEmpty()) continue;
                Geometry clip = factory.toGeometry(wide);
                List<Geometry> near = new ArrayList<>(hits.size());
                for (Geometry g : hits) {
                    Geometry inside = wide.contains(g.getEnvelopeInternal()) ? g
                            : overlay(g, clip, OverlayNG.INTERSECTION);
                    if (!inside.isEmpty()) near.add(inside);
                }
                if (near.isEmpty()) continue;
                Geometry joined;
                if (water) {
                    // Lines, and the odd point (a waterfall node), as the old buffer had them.
                    Geometry local = AffineTransformation.scaleInstance(k, 1).transform(factory.buildGeometry(near));
                    joined = AffineTransformation.scaleInstance(1 / k, 1).transform(local.buffer(WATER_BAND_M / M_PER_DEG, 4));
                } else {
                    joined = union(PolygonExtracter.getPolygons(factory.buildGeometry(near)), factory);
                }
                Geometry simple = TopologyPreservingSimplifier.simplify(joined, simplifyDeg);
                if (minM2 > 0) simple = atLeast(simple, minM2, factory);
                Geometry piece = overlay(simple, factory.toGeometry(cell), OverlayNG.INTERSECTION);
                for (Object p : PolygonExtracter.getPolygons(piece)) pieces.add((Polygon) p);
            }
        }
        return factory.createMultiPolygon(pieces.toArray(new Polygon[0]));
    }

    /** The polygons of `g` of at least `minM2` square metres. */
    static Geometry atLeast(Geometry g, double minM2, GeometryFactory factory) {
        List<Polygon> kept = new ArrayList<>();
        for (Object o : PolygonExtracter.getPolygons(g)) {
            Polygon p = (Polygon) o;
            if (squareMetres(p) >= minM2) kept.add(p);
        }
        return kept.size() == g.getNumGeometries() ? g : factory.createMultiPolygon(kept.toArray(new Polygon[0]));
    }

    static double squareMetres(Geometry g) {
        return g.getArea() * M_PER_DEG * M_PER_DEG * Math.cos(Math.toRadians(g.getCentroid().getY()));
    }

    /**
     * OverlayNG with its own fallbacks; if those fail too (OSM has the odd
     * polygon that is invalid in a way buffer(0) leaves), the inputs are fixed
     * and snap-rounded to 1e-7 degrees (1 cm), which OverlayNG always completes.
     */
    static Geometry overlay(Geometry a, Geometry b, int op) {
        try {
            return OverlayNGRobust.overlay(a, b, op);
        } catch (TopologyException e) {
            return OverlayNG.overlay(GeometryFixer.fix(a), GeometryFixer.fix(b), op, CM);
        }
    }

    /** A union of polygons, with the same fallback as {@link #overlay}. */
    @SuppressWarnings({"rawtypes", "unchecked"})
    static Geometry union(List polygons, GeometryFactory factory) {
        try {
            return OverlayNGRobust.union((List<Geometry>) polygons, factory);
        } catch (TopologyException e) {
            return UnaryUnionNG.union(GeometryFixer.fix(factory.buildGeometry(polygons)), CM);
        }
    }

    /**
     * Calls {@code each} with every feature of a GeoJSON file, one at a time, and
     * returns how many there were. The file is a sequence of features (one per
     * line) or a FeatureCollection, whose features array is streamed too.
     */
    static int forEachFeature(ObjectMapper mapper, String path, Consumer<JsonNode> each) throws IOException {
        int n = 0;
        try (JsonParser p = mapper.getFactory().createParser(new File(path))) {
            JsonToken t;
            while ((t = p.nextToken()) != null) {
                if (t != JsonToken.START_OBJECT) throw new IOException(path + ": expected a GeoJSON object, found " + t);
                ObjectNode root = mapper.createObjectNode();
                while (p.nextToken() == JsonToken.FIELD_NAME) {
                    String name = p.currentName();
                    if (p.nextToken() == JsonToken.START_ARRAY && name.equals("features")) {
                        while (p.nextToken() == JsonToken.START_OBJECT) {
                            each.accept(p.readValueAsTree());
                            n++;
                        }
                    } else {
                        root.set(name, p.readValueAsTree());
                    }
                }
                if (root.path("type").asText().equals("Feature")) {
                    each.accept(root);
                    n++;
                }
            }
        }
        return n;
    }

    static Geometry geometry(ObjectMapper mapper, JsonNode feature) {
        try {
            return mapper.treeToValue(feature.get("geometry"), Geometry.class);
        } catch (IOException e) {
            throw new IllegalArgumentException("bad geometry", e);
        }
    }

    public static void main(String[] args) throws Exception {
        ObjectMapper mapper = new ObjectMapper().registerModule(new JtsModule());
        String mode = args[0];
        boolean busy = mode.equals("busy");
        double simplifyM = busy ? BUSY_SIMPLIFY_M : SIMPLIFY_M;
        double minM2 = busy ? 0 : MIN_PIECE_M2;
        for (int i = 3; i < args.length; i++) {
            if (args[i].startsWith("--simplify-m=")) simplifyM = Double.parseDouble(args[i].substring(13));
            else if (args[i].startsWith("--min-m2=")) minM2 = Double.parseDouble(args[i].substring(9));
            else throw new IllegalArgumentException("unknown option " + args[i] + " (--simplify-m=<m>, --min-m2=<m2>)");
        }
        if (!(simplifyM >= 0) || !(minM2 >= 0)) throw new IllegalArgumentException("--simplify-m and --min-m2 must be 0 or more");
        List<Geometry> parts = new ArrayList<>();
        int read;
        if (mode.equals("green")) {
            read = forEachFeature(mapper, args[1], f -> {
                Geometry g = geometry(mapper, f);
                if (g == null || g.isEmpty()) return;
                if (!g.isValid()) g = g.buffer(0);
                JsonNode props = f.get("properties");
                boolean grass = props != null && props.has("landuse")
                        && props.get("landuse").asText().equals("grass");
                if (squareMetres(g) < (grass ? MIN_GRASS_M2 : MIN_AREA_M2)) return;
                parts.add(g);
            });
        } else if (mode.equals("busy")) {
            read = forEachFeature(mapper, args[1], f -> {
                if (!BUSY.contains(f.path("properties").path("highway").asText())) return;
                parts.add(band(geometry(mapper, f), BUSY_BAND_M));
            });
        } else if (mode.equals("water")) {
            // Rivers, streams and canals, and the edges of lakes and ponds.
            read = forEachFeature(mapper, args[1], f -> {
                Geometry g = geometry(mapper, f);
                if (g == null || g.isEmpty()) return;
                if (g.getDimension() == 2) {
                    if (!g.isValid()) g = g.buffer(0);
                    if (squareMetres(g) < MIN_POND_M2) return;
                    g = g.getBoundary();
                }
                parts.add(g);
            });
        } else if (mode.equals("residential") || mode.equals("livestock")) {
            read = forEachFeature(mapper, args[1], f -> {
                Geometry g = geometry(mapper, f);
                if (g == null || g.isEmpty() || g.getDimension() != 2) return;
                parts.add(g.isValid() ? g : g.buffer(0));
            });
        } else if (mode.equals("meet")) {
            // Polygons and points alike, with a band round them: the path past the fence counts.
            read = forEachFeature(mapper, args[1], f -> {
                Geometry g = geometry(mapper, f);
                if (g == null || g.isEmpty()) return;
                if (g.getDimension() == 2 && !g.isValid()) g = g.buffer(0);
                parts.add(band(g, MEET_BAND_M));
            });
        } else {
            throw new IllegalArgumentException("mode must be green, busy, water, residential, livestock or meet");
        }
        long t0 = System.currentTimeMillis();
        GeometryFactory factory = new GeometryFactory();
        Geometry simple = tiles(parts, factory, mode.equals("water"), simplifyM, minM2);
        Map<String, Object> feature = new LinkedHashMap<>();
        feature.put("type", "Feature");
        feature.put("id", mode);
        feature.put("properties", Map.of());
        feature.put("geometry", simple);
        Map<String, Object> fc = new LinkedHashMap<>();
        fc.put("type", "FeatureCollection");
        fc.put("features", List.of(feature));
        mapper.writeValue(new File(args[2]), fc);
        System.out.printf("%s: read %d, kept %d, simplify %s m, min %s m2, %d pieces, %d vertices, %d ms%n", mode,
                read, parts.size(), simplifyM, minM2, simple.getNumGeometries(), simple.getNumPoints(),
                System.currentTimeMillis() - t0);
    }
}
