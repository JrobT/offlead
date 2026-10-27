// Router spike: builds GraphHopper custom areas (`custom_areas.directory`) so
// the custom models can say `in_green`, `in_busy`, `in_water` and
// `in_residential`.
//
//   java -cp graphhopper-web-11.1.jar areas.java green in.geojson out.geojson
//   java -cp graphhopper-web-11.1.jar areas.java busy roads.geojsonseq out.geojson
//   java -cp graphhopper-web-11.1.jar areas.java water water.geojson out.geojson
//   java -cp graphhopper-web-11.1.jar areas.java residential residential.geojson out.geojson
//
// green: `osmium export` polygons of parks, commons, woods, grass, heath ...
//        (areas under 0.2 ha dropped, grass under 0.5 ha dropped), unioned.
// busy:  a 15 m band either side of trunk, primary, secondary and tertiary
//        roads, so pavements mapped as separate footways beside them can be
//        penalised like the road itself.
// water: a 25 m band along rivers, streams and canals and round the edges
//        of lakes and ponds (>= 500 m2), for "by the water" paths.
// residential: landuse=residential, for walks through housing estates.
//
// Polygons must be unioned: GraphHopper tests areas with a JTS
// PreparedPolygon, whose point-in-polygon test is even-odd, so overlapping
// parts (a wood inside a park) would read as "outside".
//
// Runs on the JTS and Jackson classes bundled in the GraphHopper jar.
import com.bedatadriven.jackson.datatype.jts.JtsModule;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.locationtech.jts.geom.Geometry;
import org.locationtech.jts.geom.GeometryFactory;
import org.locationtech.jts.geom.util.AffineTransformation;
import org.locationtech.jts.operation.union.UnaryUnionOp;
import org.locationtech.jts.simplify.TopologyPreservingSimplifier;

import java.io.BufferedReader;
import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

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
    /** ~1.5 m simplification keeps the area small without moving edges. */
    static final double SIMPLIFY_DEG = 0.000015;

    /** A band `meters` either side of a geometry, buffered in a local equirectangular frame. */
    static Geometry band(Geometry g, double meters) {
        double k = Math.cos(Math.toRadians(g.getCentroid().getY()));
        Geometry local = AffineTransformation.scaleInstance(k, 1).transform(g);
        return AffineTransformation.scaleInstance(1 / k, 1).transform(local.buffer(meters / M_PER_DEG, 4));
    }

    public static void main(String[] args) throws Exception {
        ObjectMapper mapper = new ObjectMapper().registerModule(new JtsModule());
        String mode = args[0];
        List<Geometry> parts = new ArrayList<>();
        int read = 0;
        if (mode.equals("green")) {
            for (JsonNode f : mapper.readTree(new File(args[1])).get("features")) {
                read++;
                Geometry g = mapper.treeToValue(f.get("geometry"), Geometry.class);
                if (g == null || g.isEmpty()) continue;
                if (!g.isValid()) g = g.buffer(0);
                JsonNode props = f.get("properties");
                boolean grass = props != null && props.has("landuse")
                        && props.get("landuse").asText().equals("grass");
                double lat = g.getCentroid().getY();
                double m2 = g.getArea() * M_PER_DEG * M_PER_DEG * Math.cos(Math.toRadians(lat));
                if (m2 < (grass ? MIN_GRASS_M2 : MIN_AREA_M2)) continue;
                parts.add(g);
            }
        } else if (mode.equals("busy")) {
            try (BufferedReader in = Files.newBufferedReader(Path.of(args[1]))) {
                String row;
                while ((row = in.readLine()) != null) {
                    if (row.isBlank()) continue;
                    read++;
                    JsonNode f = mapper.readTree(row);
                    if (!BUSY.contains(f.path("properties").path("highway").asText())) continue;
                    Geometry line = mapper.treeToValue(f.get("geometry"), Geometry.class);
                    parts.add(band(line, BUSY_BAND_M));
                }
            }
        } else if (mode.equals("water")) {
            // Rivers, streams and canals, and the edges of lakes and ponds.
            for (JsonNode f : mapper.readTree(new File(args[1])).get("features")) {
                read++;
                Geometry g = mapper.treeToValue(f.get("geometry"), Geometry.class);
                if (g == null || g.isEmpty()) continue;
                if (g.getDimension() == 2) {
                    if (!g.isValid()) g = g.buffer(0);
                    double lat = g.getCentroid().getY();
                    double m2 = g.getArea() * M_PER_DEG * M_PER_DEG * Math.cos(Math.toRadians(lat));
                    if (m2 < MIN_POND_M2) continue;
                    g = g.getBoundary();
                }
                parts.add(g);
            }
        } else if (mode.equals("residential")) {
            for (JsonNode f : mapper.readTree(new File(args[1])).get("features")) {
                read++;
                Geometry g = mapper.treeToValue(f.get("geometry"), Geometry.class);
                if (g == null || g.isEmpty() || g.getDimension() != 2) continue;
                parts.add(g.isValid() ? g : g.buffer(0));
            }
        } else {
            throw new IllegalArgumentException("mode must be green, busy, water or residential");
        }
        long t0 = System.currentTimeMillis();
        GeometryFactory factory = new GeometryFactory();
        // Water is lines: one buffer of them all is far faster than a union of
        // one buffer per stream.
        Geometry union = mode.equals("water")
                ? band(factory.buildGeometry(parts), WATER_BAND_M)
                : UnaryUnionOp.union(parts, factory);
        Geometry simple = TopologyPreservingSimplifier.simplify(union, SIMPLIFY_DEG);
        Map<String, Object> feature = new LinkedHashMap<>();
        feature.put("type", "Feature");
        feature.put("id", mode);
        feature.put("properties", Map.of());
        feature.put("geometry", simple);
        Map<String, Object> fc = new LinkedHashMap<>();
        fc.put("type", "FeatureCollection");
        fc.put("features", List.of(feature));
        mapper.writeValue(new File(args[2]), fc);
        System.out.printf("%s: read %d, kept %d, union %d polygons, %d vertices, %d ms%n", mode,
                read, parts.size(), simple.getNumGeometries(), simple.getNumPoints(),
                System.currentTimeMillis() - t0);
    }
}
